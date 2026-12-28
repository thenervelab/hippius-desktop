//! Static guards on the three release lanes.
//!
//! Every failure pinned here is SILENT: nothing errors, nothing is annotated,
//! and the build publishes. They surface only as "the update never arrived",
//! "the beta build behaves like production", or "the Finder extension
//! disappeared" — weeks later and far from the edit that caused them. None is
//! reachable from a unit test, since they live in workflow files and across
//! config files, so those files are read directly.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;

fn collect_yaml_files(dir: &std::path::Path, prefix: &str, out: &mut Vec<(String, String)>) {
    for entry in fs::read_dir(dir).unwrap_or_else(|err| panic!("read {}: {err}", dir.display())) {
        let entry = entry.expect("dir entry");
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        let label = format!("{prefix}/{name}");
        if path.is_dir() {
            collect_yaml_files(&path, &label, out);
        } else if path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("yml") || ext.eq_ignore_ascii_case("yaml"))
        {
            out.push((label, fs::read_to_string(&path).expect("read workflow yaml")));
        }
    }
}

fn collect_run_scripts(value: &serde_yaml::Value, out: &mut Vec<String>) {
    match value {
        serde_yaml::Value::Mapping(map) => {
            for (k, v) in map {
                if k.as_str() == Some("run") {
                    if let Some(script) = v.as_str() {
                        out.push(script.to_string());
                    }
                } else {
                    collect_run_scripts(v, out);
                }
            }
        }
        serde_yaml::Value::Sequence(seq) => {
            for item in seq {
                collect_run_scripts(item, out);
            }
        }
        _ => {}
    }
}

/// Every CI step that creates `src-tauri/.env` from `TAURI_ENV_FILE` pipes it
/// through `scripts/write-tauri-env.sh`, so the allowlist applies on every lane
/// — `ci.yml`, every release lane, and every composite action under
/// `.github/actions/**` — and no step copies the secret into the file directly.
#[test]
fn every_ci_env_file_write_goes_through_the_allowlist_script() {
    let mut files = Vec::new();
    for dir in ["../.github/workflows", "../.github/actions"] {
        let path = std::path::PathBuf::from(format!("{}/{dir}", env!("CARGO_MANIFEST_DIR")));
        collect_yaml_files(&path, dir, &mut files);
    }

    let mut writers = 0;
    for (name, text) in &files {
        let document: serde_yaml::Value = serde_yaml::from_str(text).unwrap_or_else(|err| panic!("{name} is not valid YAML: {err}"));
        let mut run_scripts = Vec::new();
        collect_run_scripts(&document, &mut run_scripts);

        // 1. Inside any executed `run:` script, `src-tauri/.env` may never be
        // touched directly (blocking `>`, `>>`, `tee`, `cp`, `"src-tauri/.env"`,
        // `./src-tauri/.env`, etc.), and every reference to `TAURI_ENV_FILE` or
        // `inputs.tauri-env` (regardless of `${...}` or quoting) must pipe
        // through `scripts/write-tauri-env.sh`.
        for script in &run_scripts {
            for line in script.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')) {
                assert!(
                    !line.contains("src-tauri/.env"),
                    "{name} references src-tauri/.env directly in a run step; pipe through scripts/write-tauri-env.sh instead: {line}"
                );
                if line.contains("TAURI_ENV_FILE") || line.contains("inputs.tauri-env") {
                    assert!(
                        line.contains("| bash scripts/write-tauri-env.sh"),
                        "{name} uses TAURI_ENV_FILE / inputs.tauri-env without the allowlist script: {line}"
                    );
                    writers += 1;
                }
            }
        }

        // 2. Outside `run:` scripts, any non-comment YAML line mentioning
        // `TAURI_ENV_FILE` or `inputs.tauri-env` may only be an explicit
        // `env:`/`with:` binding or the allowlist writer itself.
        for line in text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')) {
            if line.contains("TAURI_ENV_FILE") || line.contains("inputs.tauri-env") {
                let allowed_binding = line == "TAURI_ENV_FILE: ${{ secrets.TAURI_ENV_FILE }}"
                    || line == "TAURI_ENV_FILE: ${{ inputs.tauri-env }}"
                    || line == "tauri-env: ${{ secrets.TAURI_ENV_FILE }}"
                    || line.contains("| bash scripts/write-tauri-env.sh");
                assert!(
                    allowed_binding,
                    "{name} references TAURI_ENV_FILE / inputs.tauri-env outside an allowlisted binding or write-tauri-env.sh: {line}"
                );
            }
        }
    }
    // Guards against silent drift across jobs: currently 10 writers (1 in
    // rust-ci-setup, 1 in tauri-build, 3 in tauri-beta, 3 in tauri-staging,
    // 2 in ci.yml).
    assert!(
        writers >= 10,
        "expected at least 10 .env writers across CI workflows/actions, saw {writers}"
    );
}

/// Local packaged builds (`pnpm tauri:build` and `scripts/build-mac-local.sh`)
/// must run `scripts/dev-env.mjs --build` before `tauri build` so non-allowlisted
/// keys in a developer's `src-tauri/.env` are stripped before bundling.
#[test]
fn local_packaged_builds_filter_env_with_build_flag() {
    let package_json: serde_json::Value = serde_json::from_str(&repo_file("../package.json")).expect("package.json is valid JSON");
    let tauri_build_script = package_json["scripts"]["tauri:build"]
        .as_str()
        .expect("package.json defines scripts[\"tauri:build\"]");
    let dev_env_pos = tauri_build_script
        .find("scripts/dev-env.mjs --build")
        .expect("package.json tauri:build must invoke scripts/dev-env.mjs --build");
    let build_pos = tauri_build_script
        .find("tauri build")
        .expect("package.json tauri:build invokes tauri build");
    assert!(
        dev_env_pos < build_pos,
        "package.json tauri:build must run scripts/dev-env.mjs --build BEFORE tauri build"
    );

    let mac_local = repo_file("../scripts/build-mac-local.sh");
    let lines = code_lines(&mac_local);
    let mac_dev_env = position_of(&lines, "scripts/dev-env.mjs --build").expect("scripts/build-mac-local.sh must invoke scripts/dev-env.mjs --build");
    let mac_tauri_build = position_of(&lines, "tauri build").expect("scripts/build-mac-local.sh invokes tauri build");
    assert!(
        mac_dev_env < mac_tauri_build,
        "scripts/build-mac-local.sh must run scripts/dev-env.mjs --build BEFORE tauri build"
    );
}

fn repo_file(relative: &str) -> String {
    let path = format!("{}/{relative}", env!("CARGO_MANIFEST_DIR"));
    fs::read_to_string(&path).unwrap_or_else(|err| panic!("read {path}: {err}"))
}

/// The artifact `tauri-action` uploads before the finalize step embeds the
/// Finder extension and notarizes. A different FILENAME from the finalized
/// tarball, so the finalize step's `--clobber` cannot replace it.
const PRE_FINALIZE_ARTIFACT: &str = "Hippius_universal.app.tar.gz";

/// One workflow job, reduced to what these pins reason about.
struct Job {
    /// Jobs this one waits for, however `needs:` was spelled.
    needs: Vec<String>,
    /// Every `run:` script in the job, concatenated.
    script: String,
}

/// Parse a workflow into its job graph.
///
/// Structural rather than textual on purpose: the guarantee being pinned is
/// "publication happens downstream of verification", which is a property of the
/// `needs:` edges. A grep for both strings in one file would keep passing after
/// someone moved the verify job off the publish job's dependency chain — the
/// exact edit that would reopen the hole.
fn workflow_jobs(lane: &str) -> HashMap<String, Job> {
    let text = repo_file(&format!("../.github/workflows/{lane}"));
    let document: serde_yaml::Value = serde_yaml::from_str(&text).unwrap_or_else(|err| panic!("{lane} is not valid YAML: {err}"));

    let jobs = document
        .get("jobs")
        .and_then(serde_yaml::Value::as_mapping)
        .unwrap_or_else(|| panic!("{lane} declares no jobs"));

    jobs.iter()
        .filter_map(|(name, body)| {
            let name = name.as_str()?.to_string();

            // `needs:` is either a single job name or a list of them.
            let needs = match body.get("needs") {
                Some(serde_yaml::Value::String(one)) => vec![one.clone()],
                Some(serde_yaml::Value::Sequence(many)) => many.iter().filter_map(|value| value.as_str().map(str::to_string)).collect(),
                _ => Vec::new(),
            };

            let script = body
                .get("steps")
                .and_then(serde_yaml::Value::as_sequence)
                .map(|steps| {
                    steps
                        .iter()
                        .filter_map(|step| step.get("run").and_then(serde_yaml::Value::as_str))
                        .collect::<Vec<_>>()
                        .join("\n")
                })
                .unwrap_or_default();

            Some((name, Job { needs, script }))
        })
        .collect()
}

/// The single job whose script contains `needle`, panicking unless there is
/// exactly one — two would make "which job publishes" ambiguous, and the pin
/// would then be guarding the wrong one.
fn only_job_running(jobs: &HashMap<String, Job>, needle: &str, lane: &str) -> String {
    let mut found: Vec<&String> = jobs.iter().filter(|(_, job)| job.script.contains(needle)).map(|(name, _)| name).collect();
    found.sort();

    assert_eq!(found.len(), 1, "expected exactly one job in {lane} running `{needle}`, found {found:?}");
    found[0].clone()
}

/// Whether any job `start` transitively depends on satisfies `predicate`.
fn dependency_satisfies(jobs: &HashMap<String, Job>, start: &str, predicate: impl Fn(&Job) -> bool) -> bool {
    let mut seen: HashSet<String> = HashSet::new();
    let mut queue: VecDeque<String> = VecDeque::from([start.to_string()]);

    while let Some(name) = queue.pop_front() {
        if !seen.insert(name.clone()) {
            continue;
        }
        let Some(job) = jobs.get(&name) else { continue };
        if predicate(job) {
            return true;
        }
        queue.extend(job.needs.iter().cloned());
    }
    false
}

/// The value `release_channel::parse_release_channel` matches for the beta lane.
///
/// Duplicated as a literal rather than imported: the point is to compare the
/// workflow against the parser, and importing the parser's own constant would
/// let a rename satisfy both sides at once.
const BETA_CHANNEL_VALUE: &str = "beta";

/// `tauri-beta.yml` must export the channel string the parser recognizes.
///
/// `parse_release_channel` fails safe — anything it does not recognize is
/// Production. That is the right direction for an unset value and the wrong one
/// for a typo here: `HIPPIUS_RELEASE_CHANNEL: betta` would produce a beta build
/// that reports itself as production, so its update checks would follow the
/// production manifest and the in-app switch would show the wrong channel. The
/// build succeeds and the release publishes either way.
#[test]
fn the_beta_workflow_exports_the_channel_the_parser_recognizes() {
    let workflow = repo_file("../.github/workflows/tauri-beta.yml");
    let expected = format!("HIPPIUS_RELEASE_CHANNEL: {BETA_CHANNEL_VALUE}");

    assert!(
        workflow.contains(&expected),
        "tauri-beta.yml must set `{expected}`; parse_release_channel treats any other value as \
         Production, so a typo silently ships a beta build that reports itself as production"
    );
}

/// The tag Rust checks and the tag the workflow writes must be the same one.
///
/// They are declared in two files with nothing connecting them. If they drift,
/// `publish-manifest` keeps succeeding, the release list looks healthy, and beta
/// builds check a URL nobody publishes to — so the lane silently stops updating.
/// Derived from the Rust constant rather than hardcoded, so the pin cannot be
/// satisfied by editing both sides to the same wrong value.
#[test]
fn the_beta_workflow_publishes_to_the_tag_rust_checks() {
    let manifest = tauri_project_lib::release_channel::ReleaseChannel::Beta
        .manifest_url()
        .expect("beta publishes a manifest");

    // ".../releases/download/<tag>/latest.json"
    let tag = manifest
        .rsplit_once("/latest.json")
        .and_then(|(head, _)| head.rsplit_once('/'))
        .map(|(_, tag)| tag)
        .expect("beta manifest URL ends in /<tag>/latest.json");

    // A tag equal to the branch name makes `git push origin beta` fail with
    // "src refspec beta matches more than one" for everyone, and `git checkout
    // beta` ambiguous — breaking the promotion flow the lane exists for.
    assert_ne!(tag, "beta", "the beta manifest tag must not collide with the `beta` branch name");

    let workflow = repo_file("../.github/workflows/tauri-beta.yml");
    assert!(
        workflow.contains(&format!("gh release upload {tag} --repo")),
        "tauri-beta.yml must upload latest.json to the `{tag}` release; Rust checks that tag and \
         nothing else connects the two"
    );
    assert!(
        workflow.contains(&format!("gh release create {tag} --repo")),
        "tauri-beta.yml must create the `{tag}` release on first run"
    );
}

/// The beta workflow must be able to read `STATE_EPOCH` out of the source.
///
/// It greps for `const STATE_EPOCH: u32 = <n>` and writes the value into
/// `latest.json`. Rename the constant or change its type and the grep finds
/// nothing — the workflow now fails loudly rather than omitting the key, but
/// only because the declaration shape is what it matches on. This pins that
/// shape from the other side, so the break is caught in CI on the PR that
/// causes it rather than on the next beta release.
///
/// An omitted key is not a loud failure downstream: every build reads a missing
/// epoch as "unknown" and PERMITS the switch, which silently disables the
/// downgrade guard.
#[test]
fn the_state_epoch_declaration_stays_greppable() {
    let source = repo_file("src/updates.rs");
    let declaration = source
        .lines()
        .find(|line| line.trim_start().starts_with("const STATE_EPOCH: u32 = "))
        .expect("updates.rs declares `const STATE_EPOCH: u32 = <n>;` — tauri-beta.yml greps for exactly this shape");

    let value = declaration
        .trim()
        .trim_start_matches("const STATE_EPOCH: u32 = ")
        .trim_end_matches(';')
        .trim();
    assert!(
        value.chars().all(|c| c.is_ascii_digit()) && !value.is_empty(),
        "STATE_EPOCH must be a bare integer literal; tauri-beta.yml greps the digits out of this line, \
         and an expression would make the manifest claim an epoch the code does not have"
    );

    let workflow = repo_file("../.github/workflows/tauri-beta.yml");
    assert!(
        workflow.contains("const STATE_EPOCH: u32 = "),
        "tauri-beta.yml must still parse STATE_EPOCH out of updates.rs to write it into latest.json"
    );
    assert!(
        workflow.contains(".stateEpoch = $epoch"),
        "tauri-beta.yml must write the epoch into latest.json; without it every build reads the beta \
         lane's epoch as unknown and permits the switch"
    );
}

/// Every beta platform job must publish a DRAFT, and something must un-draft it.
///
/// The three jobs have no `needs:` on each other and each upserts the same tag
/// with `overwrite: true`, so the release's properties are whatever the job that
/// arrived FIRST asked for. One job setting `releaseDraft: true` while the others
/// say `false` therefore does nothing — which is exactly what shipped: the
/// `v0.5.0-beta.3` run published a release carrying macOS and Linux assets and no
/// Windows installer, because the Linux job finished first.
///
/// `tauri-build.yml` cannot hit this because it builds the three platforms as a
/// MATRIX, so there is one setting rather than three. This lane inherited
/// staging's three-independent-jobs shape, where every release property is
/// raceable — the same class the `releaseName` comment there already warns about.
///
/// Asserts on the count as well as the values: a fourth job added without the
/// setting would otherwise pass while reintroducing the race.
#[test]
fn every_beta_job_publishes_a_draft() {
    let workflow = repo_file("../.github/workflows/tauri-beta.yml");

    let settings: Vec<&str> = workflow
        .lines()
        .filter_map(|line| line.trim().strip_prefix("releaseDraft:"))
        .map(str::trim)
        .collect();

    assert_eq!(
        settings.len(),
        3,
        "expected one releaseDraft per platform job in tauri-beta.yml, found {}: {settings:?}",
        settings.len()
    );
    assert!(
        settings.iter().all(|value| *value == "true"),
        "every beta platform job must publish a draft, found {settings:?}; the jobs race to create \
         the release and the first one's setting wins, so a single `false` publishes a half-built \
         release with whatever assets happen to exist at that moment"
    );

    // A draft nothing un-drafts is worse than no draft at all — the release
    // would never become visible.
    assert!(
        workflow.contains("--draft=false"),
        "publish-manifest must flip the release out of draft once the manifest is correct; \
         without it every beta release stays invisible"
    );
}

/// Staging publishes no manifest, so it must not be handed a separate updater
/// key either.
///
/// The two used to travel together: staging received its own pubkey while
/// keeping the production endpoint, so every check fetched the production
/// manifest and failed signature verification — which the updater reports as
/// "no update available", not as a misconfiguration. Every lane now signs with
/// the one `TAURI_SIGNING_PRIVATE_KEY`.
#[test]
fn no_lane_patches_a_channel_specific_updater_key() {
    for lane in ["tauri-staging.yml", "tauri-beta.yml", "tauri-build.yml"] {
        let workflow = repo_file(&format!("../.github/workflows/{lane}"));

        assert!(
            !workflow.contains("TAURI_SIGNING_PRIVATE_KEY_STAGING"),
            "{lane} signs with a channel-specific key; every lane shares TAURI_SIGNING_PRIVATE_KEY \
             so that a build can verify any channel's manifest"
        );
        assert!(
            !workflow.contains("TAURI_UPDATER_PUBKEY_STAGING"),
            "{lane} patches a channel-specific pubkey into tauri.conf.json; that is the merge \
             hazard the one-key model removes"
        );
    }
}

/// The committed pubkey must stay the one key every lane signs with.
///
/// Its sibling above only forbids a WORKFLOW from patching the key, which is
/// the mechanism that has since been deleted. The committed value was never
/// pinned, and that is the half that shipped: a pubkey swapped in `tauri.conf.json`
/// for internal preview signing stayed on the lane for three months, so those
/// builds verify with a key nothing is signed with and fail every update with
/// minisign's "The signature was created with a different key than the one
/// provided".
///
/// This is unrecoverable in the field rather than merely broken — the pubkey is
/// compiled into the binary, so no re-signing, manifest edit, or later release
/// can reach an install that already has the wrong one; a manual reinstall is
/// the only remedy. That asymmetry is why the value is pinned and not just
/// reviewed. It also covers all three lanes at once: they share this one file,
/// so a branch that edits the key fails its own CI before it can merge.
///
/// A literal, because nothing in-repo can derive it — the matching private key
/// is the `TAURI_SIGNING_PRIVATE_KEY` secret. Rotating the key therefore means
/// deliberately editing this pin, which is the review the change needs.
#[test]
fn the_committed_updater_pubkey_is_the_one_every_lane_signs_with() {
    // minisign public key E411FB37072F234F, base64 of the whole `.pub` file.
    // Split only to stay inside the line width; the halves concatenate verbatim.
    const UPDATER_PUBKEY: &str = concat!(
        "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEU0MTFGQjM3MDcyRjIzNEYK",
        "UldSUEl5OEhOL3NSNUdYMmxpUG1WUWtiTWd1TDRjMkt6aXBveFdmYmx3TjJTd01UUW1IMmJGZUgK",
    );

    let conf: serde_json::Value = serde_json::from_str(&repo_file("tauri.conf.json")).expect("tauri.conf.json is valid JSON");

    let pubkey = conf["plugins"]["updater"]["pubkey"]
        .as_str()
        .expect("tauri.conf.json declares plugins.updater.pubkey");

    assert_eq!(
        pubkey, UPDATER_PUBKEY,
        "tauri.conf.json carries an updater pubkey that is not the one every lane signs with. \
         Shipping it strands every install it reaches — the key is compiled in, so those builds \
         can never auto-update again. Change this pin only when rotating TAURI_SIGNING_PRIVATE_KEY."
    );
}

/// The app's macOS floor must not drop below the Finder extension's.
///
/// Three files declare it and nothing connected them. The floor was Tauri's
/// default `10.13.0` while the appex targeted `11.0` and
/// `enablement.rs::is_extension_enabled` sent `isExtensionEnabled` — a 10.14+
/// selector — with no availability check, on the strength of a comment claiming
/// the minimum was "well above that". On 10.13 that is an unrecognized selector
/// and the process aborts.
///
/// Raising the floor is what makes the unguarded send correct, so this pins the
/// premise rather than the conclusion: lower the app's floor again and this
/// fails, instead of a crash reaching a user on an old Mac.
#[test]
fn the_app_floor_is_at_least_the_extension_floor() {
    fn parts(version: &str) -> Vec<u32> {
        version.split('.').map(|part| part.parse().unwrap_or(0)).collect()
    }

    let project = repo_file("../macos/HippiusFinder/project.yml");
    let appex_floor = project
        .lines()
        .skip_while(|line| !line.contains("deploymentTarget:"))
        .find_map(|line| line.trim().strip_prefix("macOS:"))
        .map(|value| value.trim().trim_matches('"').to_string())
        .expect("project.yml declares deploymentTarget.macOS");

    let plist = repo_file("Info.plist");
    let plist_floor = plist
        .lines()
        .skip_while(|line| !line.contains("LSMinimumSystemVersion"))
        .find_map(|line| line.trim().strip_prefix("<string>"))
        .map(|value| value.trim_end_matches("</string>").to_string())
        .expect("Info.plist declares LSMinimumSystemVersion");

    let conf: serde_json::Value = serde_json::from_str(&repo_file("tauri.conf.json")).expect("tauri.conf.json is valid JSON");
    let conf_floor = conf
        .pointer("/bundle/macOS/minimumSystemVersion")
        .and_then(|value| value.as_str())
        .expect("tauri.conf.json declares bundle.macOS.minimumSystemVersion");

    assert_eq!(
        plist_floor, conf_floor,
        "Info.plist says {plist_floor} but tauri.conf.json says {conf_floor}; Info.plist is merged \
         OVER Tauri's generated plist, so the two disagreeing means the shipped value is whichever \
         file happens to win"
    );
    assert!(
        parts(&plist_floor) >= parts(&appex_floor),
        "the app's macOS floor ({plist_floor}) is below the Finder extension's ({appex_floor}); \
         below the extension's floor it cannot load, and below 10.14 the unguarded \
         `isExtensionEnabled` send in enablement.rs aborts on an unrecognized selector"
    );
}

/// A version bump must touch all three files together.
///
/// Every workflow derives its tag with `jq -r .version src-tauri/tauri.conf.json`,
/// so that file is canonical — but `Cargo.toml` feeds the binary's own reported
/// version and `package.json` the frontend's. When they disagree the build still
/// succeeds; it simply uploads into the PREVIOUS release instead of creating a
/// new one, or reports a version that does not match the tag it shipped under.
/// `CLAUDE.md` has required this agreement for some time and nothing enforced it.
///
/// `Info.plist` is deliberately absent: `bundle_metadata_pin.rs` asserts the
/// opposite for that file, which must NOT carry a version.
#[test]
fn the_three_version_files_agree() {
    let tauri_conf = repo_file("tauri.conf.json");
    let canonical: String = serde_json::from_str::<serde_json::Value>(&tauri_conf)
        .expect("tauri.conf.json is valid JSON")
        .get("version")
        .and_then(|value| value.as_str())
        .expect("tauri.conf.json declares a version")
        .to_string();

    let package_json = repo_file("../package.json");
    let package_version = serde_json::from_str::<serde_json::Value>(&package_json)
        .expect("package.json is valid JSON")
        .get("version")
        .and_then(|value| value.as_str())
        .expect("package.json declares a version")
        .to_string();

    // The first `version = "…"` after `[package]` — the workspace manifest has
    // one package table and dependency versions all sit under other tables.
    let cargo_toml = repo_file("Cargo.toml");
    let package_table = cargo_toml.split("[package]").nth(1).expect("Cargo.toml has a [package] table");
    let cargo_version = package_table
        .lines()
        .find_map(|line| line.trim().strip_prefix("version = "))
        .map(|value| value.trim().trim_matches('"').to_string())
        .expect("Cargo.toml [package] declares a version");

    assert_eq!(
        cargo_version, canonical,
        "src-tauri/Cargo.toml is on {cargo_version} but tauri.conf.json (which every workflow reads \
         for its tag) is on {canonical}"
    );
    assert_eq!(
        package_version, canonical,
        "package.json is on {package_version} but tauri.conf.json (which every workflow reads for \
         its tag) is on {canonical}"
    );
}

/// Every lane that writes a macOS entry into `latest.json` must write the
/// `-app` keys too, not only the bare `darwin-<arch>` ones.
///
/// `tauri-plugin-updater` resolves `[{os}-{arch}-{installer}, {os}-{arch}]` in
/// that order (`updater.rs::get_urls`), and `installer_for_bundle_type` maps a
/// macOS `.app` — which is what a DMG install reports as well — to `app`. So
/// `darwin-<arch>-app` is the key macOS actually reads, and `tauri-action`
/// pre-populates it with ITS artifact: the `--bundles app` build produced
/// BEFORE the finalize step embeds the Finder extension and notarizes.
///
/// Patching only the bare keys therefore fixes a key nothing reads. Both lanes
/// shipped that way: the DMG was correct, every macOS auto-update replaced the
/// installed app with an extension-less, unstapled one, and no job failed —
/// the manifest was valid, the signature verified, and the update installed.
#[test]
fn the_macos_manifest_patch_covers_the_key_the_updater_actually_reads() {
    // Only lanes that publish a manifest. Staging's `manifest_url()` is `None`,
    // so it writes no macOS entry and has nothing to get wrong here.
    for lane in ["tauri-build.yml", "tauri-beta.yml"] {
        let workflow = repo_file(&format!("../.github/workflows/{lane}"));

        for arch in ["aarch64", "x86_64"] {
            let bare = format!("darwin-{arch}");
            let app = format!("darwin-{arch}-app");

            assert!(
                workflow.contains(&format!("\"{bare}\"")),
                "{lane} no longer writes a {bare} entry into latest.json"
            );
            assert!(
                workflow.contains(&format!("\"{app}\"")),
                "{lane} writes {bare} but not {app}. The updater reads {app} FIRST, so the \
                 correction never reaches macOS and auto-updates serve tauri-action's \
                 pre-finalize build — no Finder extension, never notarized or stapled."
            );
        }
    }
}

/// Every lane must delete `tauri-action`'s pre-finalize artifact.
///
/// The macOS release is built `--bundles app` so the Finder extension can be
/// embedded afterwards, and `tauri-action` uploads THAT build — no
/// `HippiusFinder.appex`, never notarized, never stapled — under a name the
/// finalize step's `--clobber` does not cover. It then sits on the release page
/// beside `Hippius_universal.dmg`, reading as its sibling, while the file a user
/// actually wants is the differently-named `Hippius.app.tar.gz`.
///
/// Nothing references it once the manifest is corrected, so no job fails and no
/// updater is affected. The cost lands entirely on whoever downloads by hand and
/// installs a build with no "Share with Hippius" in it.
#[test]
fn every_lane_deletes_the_pre_finalize_artifact() {
    let sig = format!("{PRE_FINALIZE_ARTIFACT}.sig");

    for lane in ["tauri-staging.yml", "tauri-beta.yml", "tauri-build.yml"] {
        let jobs = workflow_jobs(lane);

        // Bound to the deleting JOB, and to a non-comment line inside it. A
        // file-wide substring pair passes while the two strings sit in
        // unrelated jobs, and the artifact name appears in the shell comment
        // that explains the delete — so the obvious spelling of this pin keeps
        // passing after the loop it guards has been removed.
        let deleter = only_job_running(&jobs, "gh release delete-asset", lane);
        let script = &jobs[&deleter].script;

        for asset in [PRE_FINALIZE_ARTIFACT, sig.as_str()] {
            let named_in_code = script
                .lines()
                .map(str::trim)
                .filter(|line| !line.starts_with('#'))
                .any(|line| line.contains(asset));

            assert!(
                named_in_code,
                "{lane}'s {deleter} job deletes release assets but never names {asset} in an \
                 executed line, so tauri-action's pre-finalize build stays attached to the release"
            );
        }
    }
}

/// A lane must not publish a release it has not opened and checked.
///
/// The failures the verification catches are invisible from the build log:
/// `finalize-macos-release.sh` reports success whether or not the extension made
/// it into the bundle, a manifest naming the wrong tarball is valid JSON with a
/// valid signature, and the resulting update installs cleanly. v0.5.0 shipped a
/// macOS auto-update carrying no Finder extension and no notarization staple and
/// every job was green.
///
/// So the guarantee is an ORDERING one — draft, verify, only then publish — and
/// it is pinned on the `needs:` graph rather than on the presence of the strings,
/// because moving the verify job off the publish job's dependency chain would
/// leave both strings in the file and reopen the hole.
#[test]
fn no_lane_publishes_before_verifying_the_artifacts() {
    // Staging publishes on the spot rather than as a draft and is covered by
    // `staging_verifies_before_it_uploads` instead.
    for lane in ["tauri-build.yml", "tauri-beta.yml"] {
        let jobs = workflow_jobs(lane);
        let publisher = only_job_running(&jobs, "--draft=false", lane);

        assert!(
            dependency_satisfies(&jobs, &publisher, |job| { job.script.contains("macos/verify-macos-artifacts.sh") }),
            "in {lane} the job that publishes the release ({publisher}) does not depend on any job \
             running macos/verify-macos-artifacts.sh, so a build with no Finder extension or no \
             notarization staple would publish exactly as v0.5.0 did"
        );
        assert!(
            dependency_satisfies(&jobs, &publisher, |job| { job.script.contains("scripts/verify-release-manifest.sh") }),
            "in {lane} the job that publishes the release ({publisher}) does not depend on any job \
             running scripts/verify-release-manifest.sh, so latest.json could point macOS at an \
             asset this release does not carry"
        );
    }
}

/// The beta manifest must carry the release notes, written before the rolling
/// pointer copies it.
///
/// The update dialog reads `notes` from latest.json, never the release body.
/// tauri-action fills it with the platform jobs' placeholder, so without this
/// step every beta tester saw "**Beta Build**" in place of the notes. Pinned
/// on the `needs:` graph: the job that republishes `beta-channel` must run
/// after the job that writes the notes, or it copies the placeholder.
#[test]
fn the_beta_manifest_carries_the_release_notes() {
    let lane = "tauri-beta.yml";
    let jobs = workflow_jobs(lane);
    let writer = only_job_running(&jobs, ".notes = ($notes", lane);
    let script = &jobs[&writer].script;

    assert!(
        script.contains("--rawfile notes"),
        "{lane} must pass the notes to jq as a file, so PR text can never become shell or JSON syntax"
    );
    assert!(
        script.contains("\"${work}/latest.json\" --clobber"),
        "{lane} must upload the manifest with the notes back to the versioned release"
    );

    let publisher = only_job_running(&jobs, "--draft=false", lane);
    assert!(
        dependency_satisfies(&jobs, &publisher, |job| job.script.contains(".notes = ($notes")),
        "in {lane} the job that republishes the beta manifest ({publisher}) does not run after the \
         job that writes its notes ({writer}), so testers would get the placeholder again"
    );
}

/// Staging has no draft to hold a bad build back, so it must verify BEFORE it
/// uploads.
///
/// The other two lanes build a draft and gate publication on a separate job.
/// Staging's platform jobs publish immediately (`releaseDraft: false`), so by
/// the time a separate job could run, testers can already have the build. The
/// only point of control is ahead of the upload, in the same script.
///
/// A staging DMG that looks complete and is not costs testers days — the same
/// reasoning that makes the lane stamp ` - NO FINDER EXTENSION OR RECORDING` onto the release
/// name when it builds without notarization creds.
#[test]
fn staging_verifies_before_it_uploads() {
    let jobs = workflow_jobs("tauri-staging.yml");
    let job = jobs.get("publish-tauri-macos").expect("tauri-staging.yml has a publish-tauri-macos job");

    let verify = job
        .script
        .find("macos/verify-macos-artifacts.sh")
        .expect("tauri-staging.yml's macOS job must verify the finalized artifacts");
    let upload = job
        .script
        .find("gh release upload")
        .expect("tauri-staging.yml's macOS job uploads the finalized artifacts");

    assert!(
        verify < upload,
        "tauri-staging.yml verifies the macOS artifacts only AFTER uploading them; the lane \
         publishes on the spot, so the check has to run first or testers already have the build"
    );
}

/// The bare `linux-x86_64` key is the ONLY key a Linux build resolves.
/// plugin-updater appends the installer segment (`-deb`) only when
/// `bundle_type()` is `Some`, and the marker it reads is not patched into the
/// shipped `.deb`, so it is `None` and `linux-x86_64-deb` is never searched.
/// Deleting the bare key does not stop an install — it makes every Linux
/// update CHECK fail with `TargetsNotFound`. Refusing the install belongs in
/// the app (`updates.rs::refuse_if_privileged_package`), not in the manifest.
#[test]
fn no_lane_deletes_the_bare_linux_updater_key() {
    for lane in ["tauri-build.yml", "tauri-beta.yml", "tauri-staging.yml"] {
        let workflow = repo_file(&format!("../.github/workflows/{lane}"));
        assert!(
            !workflow.contains(r#"del(.platforms["linux-x86_64"])"#),
            "{lane} deletes the bare linux-x86_64 key; that is the only key Linux reads, so \
             every Linux update check would report the channel as unreachable"
        );
    }
}

/// The publish-time verifier must catch the same deletion in a hand-edited
/// `latest.json`, which no workflow pin can see.
#[test]
fn verify_manifest_requires_the_bare_linux_key() {
    let script = repo_file("../scripts/verify-release-manifest.sh");
    assert!(
        script.contains(r#".platforms["linux-x86_64"]"#) && script.contains("TargetsNotFound"),
        "verify-release-manifest.sh must fail when linux-x86_64 is missing"
    );
}

/// Linux and Windows ship on every lane. "macOS Only" in the release body
/// becomes latest.json `notes` (tauri-action copies releaseBody), so the
/// in-app dialog told Linux QA the build was Mac-only while they were on it.
#[test]
fn no_lane_claims_macos_only() {
    for lane in ["tauri-build.yml", "tauri-beta.yml", "tauri-staging.yml"] {
        let workflow = repo_file(&format!("../.github/workflows/{lane}"));
        for (i, line) in workflow.lines().enumerate() {
            let trimmed = line.trim();
            if trimmed.starts_with('#') {
                continue;
            }
            assert!(
                !trimmed.to_ascii_lowercase().contains("macos only"),
                "{lane}:{} still says macOS Only: {trimmed}",
                i + 1
            );
        }
    }
}

/// The frontend must read the SAME channel variable Rust does.
///
/// Two independent readers of one env var with nothing connecting them.
/// The frontend build runs inside `tauri build` (`beforeBuildCommand`), so
/// the workflow's single env line reaches both — but only while
/// `next.config.ts` forwards that exact name. Rename it on either side and
/// nothing fails: the bundle's `process.env.RELEASE_CHANNEL` is simply
/// undefined, `parseBuildChannel` falls safe to production, and every
/// channel-gated feature quietly stops appearing on the lane that was
/// supposed to show it. The build succeeds, the release publishes, and the
/// only symptom is a feature nobody can find.
///
/// Derived from `release_channel.rs` rather than hardcoded, so the pin
/// cannot be satisfied by editing both sides to the same wrong value.
#[test]
fn the_frontend_reads_the_same_channel_variable_rust_does() {
    let rust = repo_file("src/release_channel.rs");
    let declaration = rust
        .lines()
        .find(|line| line.contains("option_env!"))
        .expect("release_channel.rs reads the channel through option_env!");
    let var = declaration
        .split_once("option_env!(\"")
        .and_then(|(_, rest)| rest.split_once('"'))
        .map(|(name, _)| name)
        .expect("option_env! names a variable");

    let config = repo_file("../next.config.ts");
    let expected = format!("process.env.{var}");
    assert!(
        config.contains(&expected),
        "release_channel.rs reads {var}, but next.config.ts does not forward `{expected}` — \
         channel-gated frontend flags would silently fall back to production on every lane"
    );
    assert!(
        config.contains("RELEASE_CHANNEL:"),
        "next.config.ts must expose the channel to the bundle as RELEASE_CHANNEL, which is the \
         name app/lib/buildChannel.ts reads"
    );
}

/// Non-comment lines of a shell script, trimmed.
fn code_lines(script: &str) -> Vec<&str> {
    script
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .collect()
}

fn position_of(lines: &[&str], needle: &str) -> Option<usize> {
    lines.iter().position(|line| line.contains(needle))
}

/// The screen-recording helper is not a Tauri artifact: every macOS release
/// job must build it, universal, before finalizing.
///
/// A release app looks for `Contents/MacOS/HippiusCapture` and nowhere else,
/// and without it the app hides every Record action and lists no cameras or
/// microphones. Nothing errors and nothing is annotated; testers only notice
/// that "recording is missing". The build step runs before the long Tauri
/// build so a Swift error fails the job in seconds; the finalize script
/// builds it again (cached) and embeds that.
#[test]
fn every_macos_release_job_builds_the_recording_helper() {
    for lane in ["tauri-staging.yml", "tauri-beta.yml", "tauri-build.yml"] {
        let jobs = workflow_jobs(lane);
        let finalizer = only_job_running(&jobs, "macos/finalize-macos-release.sh", lane);
        let lines = code_lines(&jobs[&finalizer].script);

        let build = position_of(&lines, "macos/build-capture-helper.sh --universal").unwrap_or_else(|| {
            panic!(
                "{lane}'s {finalizer} job never runs `macos/build-capture-helper.sh --universal`, so its \
                 macOS build ships with no screen recording"
            )
        });
        let finalize = position_of(&lines, "macos/finalize-macos-release.sh").expect("the finalize step runs");
        assert!(
            build < finalize,
            "{lane} builds the recording helper only after finalizing, when nothing embeds it any more"
        );
    }
}

/// The finalize script embeds and signs the helper BEFORE the step that
/// re-signs the app last; embedding it afterwards would break the app's seal
/// and fail notarization. Signing needs the hardened runtime, a secure
/// timestamp and the helper's own entitlements, of which `audio-input` is
/// the silent one: without it a signed build records a silent microphone.
#[test]
fn the_recording_helper_is_embedded_and_signed_before_the_app_is_sealed() {
    let finalize = repo_file("../macos/finalize-macos-release.sh");
    let lines = code_lines(&finalize);
    let built = position_of(&lines, "build-capture-helper.sh\" --universal").expect("finalize builds the universal helper");
    let embedded = position_of(&lines, "embed-capture-helper.sh").expect("finalize embeds the helper");
    let sealed = position_of(&lines, "embed-finder-extension.sh").expect("finalize embeds the extension and re-signs the app");
    assert!(built < embedded && embedded < sealed, "helper: build, embed, then the app is re-signed");

    let embed = repo_file("../macos/embed-capture-helper.sh");
    assert!(embed.contains("entitlements=\"${script_dir}/CaptureHelper.entitlements\""));
    let signing = embed.split("codesign --force").nth(1).expect("embed-capture-helper.sh signs the helper");
    for flag in ["--options runtime", "--timestamp", "--entitlements \"${entitlements}\""] {
        assert!(signing.contains(flag), "the release signing of the helper lacks {flag}");
    }
    // The local build's opt-out of the secure timestamp must never reach a
    // release: a helper without one fails notarization.
    for path in [
        "../macos/finalize-macos-release.sh",
        "../.github/workflows/tauri-build.yml",
        "../.github/workflows/tauri-beta.yml",
        "../.github/workflows/tauri-staging.yml",
    ] {
        assert!(
            !repo_file(path).contains("HIPPIUS_CODESIGN_TIMESTAMP"),
            "{path} must not skip the helper's secure timestamp"
        );
    }

    let entitlements = repo_file("../macos/CaptureHelper.entitlements");
    let squashed: String = entitlements.split_whitespace().collect();
    assert!(
        squashed.contains("<key>com.apple.security.device.audio-input</key><true/>"),
        "the helper must be allowed the microphone"
    );
    assert!(
        !entitlements.contains("allow-jit"),
        "the helper runs no JIT; keep its entitlements minimal"
    );
}

/// `verify-macos-artifacts.sh` must open the helper in both artifacts, or a
/// release without recording publishes as quietly as v0.5.0 did without its
/// Finder extension.
#[test]
fn the_artifact_check_fails_without_the_recording_helper() {
    let verify = repo_file("../macos/verify-macos-artifacts.sh");
    let bundle_checks = verify
        .split("check_app_bundle() {")
        .nth(1)
        .and_then(|rest| rest.split("\n}").next())
        .expect("verify-macos-artifacts.sh has check_app_bundle");
    assert!(
        code_lines(bundle_checks).iter().any(|line| line.starts_with("check_capture_helper ")),
        "check_app_bundle no longer checks the recording helper"
    );
    let helper_checks = verify
        .split("check_capture_helper() {")
        .nth(1)
        .and_then(|rest| rest.split("\n}").next())
        .expect("verify-macos-artifacts.sh defines check_capture_helper");
    for needle in [
        "Contents/MacOS/HippiusCapture",
        "check_universal",
        "com.apple.security.device.audio-input",
        "(runtime)",
        "Timestamp=",
    ] {
        assert!(helper_checks.contains(needle), "check_capture_helper no longer checks {needle}");
    }
}

/// A release build must not probe the CI checkout path `CARGO_MANIFEST_DIR`
/// bakes in; a stray file there would be executed. Only debug builds look in
/// the Swift package.
#[test]
fn a_release_build_looks_for_the_recording_helper_only_inside_the_app() {
    let recorder = repo_file("src/capture/recording/macos.rs");
    assert!(
        recorder.contains("#[cfg(not(debug_assertions))]\n    let dev_package: Option<PathBuf> = None;"),
        "helper_path must not look outside the app bundle in release builds"
    );
}

/// Per-platform capture readiness lives in `capture::rollout`, one floor per
/// (platform, feature). Production must enable exactly the rows marked
/// production: a staging-only row that leaked into a production build shows
/// a half-ready platform to every user, and nothing else would notice.
#[test]
fn production_enables_only_the_capture_rows_marked_production() {
    use tauri_project_lib::capture::rollout::{Feature, Platform, enabled, floor};
    use tauri_project_lib::release_channel::ReleaseChannel;

    for platform in Platform::ALL {
        for feature in Feature::ALL {
            let marked_production = floor(platform, feature) == Some(ReleaseChannel::Production);
            assert_eq!(
                enabled(ReleaseChannel::Production, platform, feature),
                marked_production,
                "{platform:?} {feature:?}: production must follow the row's floor"
            );
            let marked_beta_or_later = matches!(floor(platform, feature), Some(ReleaseChannel::Beta | ReleaseChannel::Production));
            assert_eq!(
                enabled(ReleaseChannel::Beta, platform, feature),
                marked_beta_or_later,
                "{platform:?} {feature:?}: beta must follow the row's floor"
            );
        }
    }
}

/// Screen capture carries most of the app's `cfg(windows)` code, and only the
/// release workflow builds on Windows otherwise. The Windows lane must deny
/// warnings over every target, run the capture tests, and run for any PR
/// that touches capture, whatever its base.
#[test]
fn the_windows_lane_runs_clippy_and_the_capture_tests_for_capture_prs() {
    let jobs = workflow_jobs("ci.yml");
    let windows = jobs.get("rust-windows").expect("ci.yml has a rust-windows job");
    assert!(
        windows.script.contains("cargo clippy --all-targets -- -D warnings"),
        "rust-windows must run clippy over every target with warnings denied"
    );
    assert!(
        windows.script.contains("cargo test --lib \"capture::\""),
        "rust-windows must run the capture unit tests"
    );
    let ci = repo_file("../.github/workflows/ci.yml");
    assert!(
        ci.contains("needs.changes.outputs.capture == 'true'"),
        "rust-windows must run for PRs that touch src-tauri/src/capture/**"
    );
    assert!(
        ci.contains("grep -E '^src-tauri/src/capture/' >/dev/null"),
        "the changes job must detect a capture change"
    );
}

/// Linux recording links GStreamer (gstreamer-rs), so every Linux build
/// needs its development files: a lane without them fails at `pkg-config`
/// only when it next builds, which for production is the release itself.
/// The recorder's plugins are the distro's. Every recording needs the base,
/// good and bad plugins (`videoconvert`, `mp4mux`, `h264parse`), which have
/// no alternative, so the deb DEPENDS on them: installing the .deb on its
/// own, or with recommends off, would otherwise leave recording broken. The
/// encoders (x264 or a VA driver, libav), PipeWire's plugin (Wayland only)
/// and the portal stay RECOMMENDED, and a system without them is told which
/// packages to add (`codecsMissing`).
#[test]
fn every_linux_build_has_gstreamer_and_the_deb_requires_the_plugins_every_recording_needs() {
    const DEV: [&str; 2] = ["libgstreamer1.0-dev", "libgstreamer-plugins-base1.0-dev"];
    let setup = repo_file("../.github/actions/rust-ci-setup/action.yml");
    for package in DEV {
        assert!(setup.contains(package), "rust-ci-setup must install {package}");
    }
    // The release lanes install from one script, which CI also runs on the
    // same ubuntu-22.04 image (`release-deps-linux`). On that image
    // libgstreamer1.0-dev needs libunwind-dev, which clashes with the
    // preinstalled libunwind-14-dev unless it is asked for by name first.
    let script = repo_file("../scripts/install-linux-release-deps.sh");
    for package in DEV {
        assert!(script.contains(package), "the Linux release script must install {package}");
    }
    let unwind = script
        .find("install -y libunwind-dev")
        .expect("the script installs libunwind-dev by name");
    assert!(script[unwind..].contains(DEV[0]), "libunwind-dev must be installed before GStreamer");
    for lane in ["tauri-staging.yml", "tauri-beta.yml", "tauri-build.yml"] {
        let text = repo_file(&format!("../.github/workflows/{lane}"));
        assert!(
            text.contains("bash scripts/install-linux-release-deps.sh"),
            "{lane}'s Linux leg must use the shared script"
        );
        assert!(!text.contains("libwebkit2gtk-4.1-dev"), "{lane} must not keep its own package list");
    }
    assert!(
        workflow_jobs("ci.yml")
            .get("release-deps-linux")
            .is_some_and(|job| job.script.contains("bash scripts/install-linux-release-deps.sh")),
        "CI must install the release packages on the release image"
    );
    let config: serde_json::Value = serde_json::from_str(&repo_file("tauri.conf.json")).expect("tauri.conf.json parses");
    let deb = &config["bundle"]["linux"]["deb"];
    let recommends: Vec<&str> = deb["recommends"]
        .as_array()
        .expect("deb recommends")
        .iter()
        .filter_map(|r| r.as_str())
        .collect();
    let depends: Vec<&str> = deb["depends"]
        .as_array()
        .expect("deb depends")
        .iter()
        .filter_map(|d| d.as_str())
        .collect();
    let required = ["gstreamer1.0-plugins-base", "gstreamer1.0-plugins-good", "gstreamer1.0-plugins-bad"];
    for plugin in required {
        assert!(depends.contains(&plugin), "the deb must depend on {plugin}");
        assert!(!recommends.contains(&plugin), "{plugin} is a dependency, not a recommendation");
    }
    assert!(
        depends.iter().filter(|d| d.contains("gstreamer")).all(|d| required.contains(d)),
        "only the plugins every recording needs are required"
    );
    for plugin in ["gstreamer1.0-pipewire", "gstreamer1.0-plugins-ugly", "gstreamer1.0-libav"] {
        assert!(recommends.contains(&plugin), "the deb must recommend {plugin}");
    }
}

/// Staging also builds an `.rpm`, so Fedora can be tested from an artifact
/// (the capture plan's Linux checklist); beta and production ship the
/// `.deb` alone. The rpm, like the deb, only RECOMMENDS the GStreamer
/// plugins and the portal, in Fedora's names.
#[test]
fn only_staging_builds_an_rpm_and_it_recommends_fedoras_plugins() {
    let staging = repo_file("../.github/workflows/tauri-staging.yml");
    assert!(staging.contains("args: '--bundles deb,rpm"), "staging builds deb and rpm");
    for lane in ["tauri-beta.yml", "tauri-build.yml"] {
        let text = repo_file(&format!("../.github/workflows/{lane}"));
        assert!(!text.contains("rpm"), "{lane} must not build an rpm");
    }
    let config: serde_json::Value = serde_json::from_str(&repo_file("tauri.conf.json")).expect("tauri.conf.json parses");
    let rpm = &config["bundle"]["linux"]["rpm"];
    let recommends: Vec<&str> = rpm["recommends"]
        .as_array()
        .expect("rpm recommends")
        .iter()
        .filter_map(|r| r.as_str())
        .collect();
    for package in [
        "gstreamer1-plugins-good",
        "gstreamer1-plugin-openh264",
        "gstreamer1-plugins-bad-free",
        "gstreamer1-plugin-libav",
        "pipewire-gstreamer",
    ] {
        assert!(recommends.contains(&package), "the rpm must recommend {package}");
    }
    assert!(rpm.get("depends").is_none_or(|d| !d.to_string().contains("gstreamer")));
}

/// The Linux lane runs the recorder's real GStreamer writer (the ignored
/// self-tests), with the plugins it needs installed first.
#[test]
fn the_linux_lane_runs_the_recorder_against_real_gstreamer() {
    let jobs = workflow_jobs("ci.yml");
    let linux = jobs.get("rust-linux-test").expect("ci.yml has a rust-linux-test job");
    assert!(linux.script.contains("gstreamer1.0-plugins-ugly") && linux.script.contains("gstreamer1.0-libav"));
    assert!(linux.script.contains("cargo test --lib capture::recorder_child::linux -- --ignored"));
}

/// Each Rust lane runs clippy and the tests as two parallel jobs, and the
/// lane's own name (`rust-linux`, `rust-macos`) is what branch rules
/// require. That job must wait for both halves and run even when one fails
/// (`!cancelled()`): a required check that is SKIPPED counts as passed, so
/// without it a failing clippy or test half would merge green.
#[test]
fn each_required_rust_lane_waits_for_its_clippy_and_test_halves() {
    let jobs = workflow_jobs("ci.yml");
    let ci = repo_file("../.github/workflows/ci.yml");
    let document: serde_yaml::Value = serde_yaml::from_str(&ci).expect("ci.yml parses");
    for lane in ["rust-linux", "rust-macos"] {
        let clippy = format!("{lane}-clippy");
        let test = format!("{lane}-test");
        let gate = jobs.get(lane).unwrap_or_else(|| panic!("ci.yml has a {lane} job"));
        assert!(
            gate.needs.contains(&clippy) && gate.needs.contains(&test) && gate.needs.iter().any(|n| n == "changes"),
            "{lane} waits for the changes gate, {clippy} and {test}"
        );
        assert_eq!(
            document["jobs"][lane]["if"].as_str(),
            Some("${{ !cancelled() }}"),
            "{lane} must run when a half fails"
        );
        assert!(gate.script.contains("exit 1"), "{lane} fails when a half did not pass");
        assert!(
            jobs.get(&clippy)
                .unwrap_or_else(|| panic!("ci.yml has a {clippy} job"))
                .script
                .contains("cargo clippy --all-targets -- -D warnings"),
            "{clippy} runs clippy over every target with warnings denied"
        );
        let test_job = jobs.get(&test).unwrap_or_else(|| panic!("ci.yml has a {test} job"));
        assert!(
            test_job.script.lines().any(|line| line.trim() == "cargo test"),
            "{test} runs the whole test suite"
        );
        assert_eq!(
            document["jobs"][clippy.as_str()]["if"],
            document["jobs"][test.as_str()]["if"],
            "{clippy} and {test} run on exactly the same events"
        );
    }
}

/// Rust caches are saved only by a push to a lane branch. A PR's cache is
/// readable by that PR alone, yet it counts against the repo's 10 GB cap and
/// evicted the lanes' caches, which left every later PR cold.
#[test]
fn rust_caches_are_saved_only_from_lane_pushes() {
    const LANE_PUSH: &str =
        "github.event_name == 'push' && (github.ref == 'refs/heads/staging' || github.ref == 'refs/heads/beta' || github.ref == 'refs/heads/main')";
    let setup = repo_file("../.github/actions/rust-ci-setup/action.yml");
    assert!(
        setup.contains(&format!("save-if: ${{{{ inputs.save-cache == 'true' && {LANE_PUSH} }}}}")),
        "rust-ci-setup saves only from a lane push"
    );
    let ci = repo_file("../.github/workflows/ci.yml");
    let document: serde_yaml::Value = serde_yaml::from_str(&ci).expect("ci.yml parses");
    for (name, body) in document["jobs"].as_mapping().expect("ci.yml jobs") {
        for step in body["steps"].as_sequence().into_iter().flatten() {
            if !step["uses"].as_str().is_some_and(|uses| uses.starts_with("swatinem/rust-cache@")) {
                continue;
            }
            let save_if = step["with"]["save-if"].as_str().unwrap_or_default();
            assert!(
                save_if == "false" || save_if == format!("${{{{ {LANE_PUSH} }}}}"),
                "{name:?}'s rust-cache must save only from a lane push, or never: {save_if:?}"
            );
        }
    }
}

/// The capture runtime jobs run the BUILT recorder child on real Windows and
/// Linux runners through the script that fails on "0 tests executed", only
/// for PRs that can change the child, and never on an unrelated PR (a job
/// that is skipped there must not be one anything waits on). Each failure
/// here is silent: a dropped `--ignored` or a lost gate keeps CI green while
/// the runtime evidence quietly stops.
#[test]
fn the_capture_runtime_jobs_run_the_built_recorder_for_capture_prs_only() {
    let jobs = workflow_jobs("ci.yml");
    let ci = repo_file("../.github/workflows/ci.yml");
    let document: serde_yaml::Value = serde_yaml::from_str(&ci).expect("ci.yml parses");
    for name in ["capture-runtime-windows", "capture-runtime-linux"] {
        let job = jobs.get(name).unwrap_or_else(|| panic!("ci.yml has a {name} job"));
        assert!(job.needs.iter().any(|n| n == "changes"), "{name} waits for the changes gate");
        assert!(
            job.script.contains("cargo test --test capture_recorder_runtime --no-run") && job.script.contains("scripts/capture-runtime-check.sh"),
            "{name} builds the app binary and runs the runtime checks through the script"
        );
        let body = &document["jobs"][name];
        assert_eq!(
            body["if"].as_str(),
            Some("github.event_name == 'pull_request' && needs.changes.outputs.capture_runtime == 'true'"),
            "{name} runs only for PRs that touch what the recorder child is built from"
        );
        let env_of = |key: &str| {
            body["steps"]
                .as_sequence()
                .into_iter()
                .flatten()
                .filter_map(|step| step["env"][key].as_str())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            env_of("HIPPIUS_CAPTURE_RUNTIME_REQUIRE"),
            vec!["1"],
            "{name} turns a missing setup into a failure"
        );
        assert_eq!(
            env_of("CAPTURE_RUNTIME_MIN_TESTS"),
            vec!["8"],
            "{name} expects every runtime test to execute"
        );
    }
    let linux = jobs.get("capture-runtime-linux").expect("linux runtime job");
    assert!(linux.script.contains("scripts/with-xvfb.sh") && linux.script.contains("module-null-sink"));
    assert!(
        ci.contains("echo \"capture_runtime=true\" >> \"$GITHUB_OUTPUT\""),
        "the changes job sets the gate"
    );
    let script = repo_file("../scripts/capture-runtime-check.sh");
    assert!(script.contains("--ignored") && script.contains("CAPTURE_RUNTIME_MIN_TESTS") && script.contains("RUNTIME-SKIP:"));
    // The test file's count: every test in it is #[ignore]d, and the jobs
    // expect all of them to run.
    let tests = repo_file("tests/capture_recorder_runtime.rs");
    assert_eq!(
        tests.matches("#[test]").count(),
        8,
        "update CAPTURE_RUNTIME_MIN_TESTS in ci.yml with the test count"
    );
    assert_eq!(
        tests.matches("#[ignore = \"").count(),
        8,
        "every runtime check is #[ignore]d, so plain `cargo test` stays hermetic"
    );
}

/// A hung step burns GitHub's six-hour default before anything fails, and the
/// PR shows red half a day later with no error in the log. Every CI job names
/// its own limit, sized well above its slowest cold run.
#[test]
fn every_ci_job_has_a_time_limit() {
    let ci = repo_file("../.github/workflows/ci.yml");
    let document: serde_yaml::Value = serde_yaml::from_str(&ci).expect("ci.yml parses");
    let jobs = document["jobs"].as_mapping().expect("ci.yml has jobs");
    for (name, job) in jobs {
        let name = name.as_str().unwrap_or_default();
        let limit = job["timeout-minutes"].as_u64();
        assert!(
            limit.is_some_and(|minutes| minutes <= 120),
            "ci.yml job {name} needs a timeout-minutes of at most 120"
        );
    }
}

/// A mirror that accepts the connection and then stops sending holds a bare
/// `apt-get` until the job is cancelled; apt's own timeouts do not catch it.
/// Every CI and release apt call goes through the wrapper that bounds each
/// attempt with `timeout` and retries.
#[test]
fn every_apt_call_goes_through_the_retry_wrapper() {
    let wrapper = repo_file("../scripts/apt-get-retry.sh");
    assert!(wrapper.contains("timeout \"$LIMIT\" apt-get"), "each attempt is bounded");
    let mut files = vec![
        "../.github/actions/rust-ci-setup/action.yml".to_string(),
        "../scripts/install-linux-release-deps.sh".to_string(),
    ];
    for entry in fs::read_dir(format!("{}/../.github/workflows", env!("CARGO_MANIFEST_DIR"))).expect("workflows dir") {
        let name = entry.expect("workflow entry").file_name().into_string().expect("utf-8 name");
        files.push(format!("../.github/workflows/{name}"));
    }
    for file in files {
        let text = repo_file(&file);
        for line in code_lines(&text) {
            assert!(
                !line.contains("apt-get ") || line.contains("apt-get-retry.sh"),
                "{file} calls apt-get directly: {line}"
            );
            // Steps run from different directories (several from
            // `src-tauri/`), so a workflow names the wrapper from the
            // workspace root, never relative to wherever the step runs.
            if file.contains(".github/") && line.contains("apt-get-retry.sh") {
                assert!(
                    line.contains("bash \"$GITHUB_WORKSPACE/scripts/apt-get-retry.sh\""),
                    "{file} must call the wrapper from the workspace root: {line}"
                );
            }
        }
    }
}

fn collect_yaml_strings(value: &serde_yaml::Value, out: &mut Vec<String>) {
    match value {
        serde_yaml::Value::String(s) => out.push(s.clone()),
        serde_yaml::Value::Sequence(seq) => {
            for item in seq {
                collect_yaml_strings(item, out);
            }
        }
        serde_yaml::Value::Mapping(map) => {
            for (_, v) in map {
                collect_yaml_strings(v, out);
            }
        }
        _ => {}
    }
}

fn triggers_on_pull_request(document: &serde_yaml::Value) -> bool {
    let on = document.get("on").or_else(|| document.get(serde_yaml::Value::Bool(true)));
    match on {
        Some(serde_yaml::Value::String(s)) => s == "pull_request",
        Some(serde_yaml::Value::Sequence(seq)) => seq.iter().any(|v| v.as_str() == Some("pull_request")),
        Some(serde_yaml::Value::Mapping(map)) => map.contains_key(serde_yaml::Value::String("pull_request".into())),
        _ => false,
    }
}

fn assert_release_linux_builds_stay_on_ubuntu_2204() {
    for lane in ["tauri-staging.yml", "tauri-beta.yml"] {
        let text = repo_file(&format!("../.github/workflows/{lane}"));
        let doc: serde_yaml::Value = serde_yaml::from_str(&text).unwrap_or_else(|err| panic!("{lane} parses: {err}"));
        assert_eq!(
            doc["jobs"]["publish-tauri-linux"]["runs-on"].as_str(),
            Some("ubuntu-22.04"),
            "{lane} publish-tauri-linux must stay pinned to ubuntu-22.04"
        );
    }
    let build_text = repo_file("../.github/workflows/tauri-build.yml");
    let build_doc: serde_yaml::Value = serde_yaml::from_str(&build_text).expect("tauri-build.yml parses");
    let publish_tauri = &build_doc["jobs"]["publish-tauri"];
    let publish_runs_on = publish_tauri["runs-on"].as_str().unwrap_or_default();
    assert!(
        !publish_runs_on.contains("CI_RUNS_ON"),
        "tauri-build.yml publish-tauri runs-on must not use CI_RUNS_ON: {publish_runs_on}"
    );
    let include = publish_tauri["strategy"]["matrix"]["include"]
        .as_sequence()
        .expect("tauri-build.yml publish-tauri declares strategy.matrix.include");
    assert!(
        include.iter().any(|entry| entry["platform"].as_str() == Some("ubuntu-22.04")),
        "tauri-build.yml publish-tauri must keep its ubuntu-22.04 Linux build leg"
    );
    assert!(
        include
            .iter()
            .all(|entry| !entry["platform"].as_str().unwrap_or_default().contains("CI_RUNS_ON")),
        "tauri-build.yml publish-tauri matrix must not route release builds onto CI_RUNS_ON"
    );
}

/// This repo is public, and the Linux CI jobs can run on our own runners
/// (`vars.CI_RUNS_ON_LINUX*`). Those must never execute code from outside
/// the repo: every PR-triggered job that picks its runner from a variable
/// routes a fork's pull request to GitHub-hosted `ubuntu-latest`, and no
/// workflow has a trigger that runs outside code with repo rights. A dropped
/// guard fails nothing, the fork's code simply runs on our machine. The
/// Linux release **build** jobs stay hosted on ubuntu-22.04: that image's
/// glibc is the oldest the Linux app supports, and a newer runner would
/// silently raise it.
#[test]
fn our_own_runners_never_run_a_fork_pull_request() {
    const FORK_GUARD: &str = "${{ (github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository) && ";
    const HOSTED_FALLBACK: &str = "|| 'ubuntu-latest' }}";

    let mut workflow_files = Vec::new();
    let workflows_dir = std::path::PathBuf::from(format!("{}/../.github/workflows", env!("CARGO_MANIFEST_DIR")));
    collect_yaml_files(&workflows_dir, ".github/workflows", &mut workflow_files);

    let mut guarded_per_workflow: HashMap<String, usize> = HashMap::new();
    for (label, text) in &workflow_files {
        for line in code_lines(text) {
            for trigger in ["pull_request_target", "workflow_run", "issue_comment"] {
                assert!(!line.contains(trigger), "{label} must not run on `{trigger}`: {line}");
            }
        }

        let document: serde_yaml::Value = serde_yaml::from_str(text).unwrap_or_else(|err| panic!("{label} parses: {err}"));
        if !triggers_on_pull_request(&document) {
            continue;
        }
        let mut guarded = 0;
        for (name, job) in document["jobs"].as_mapping().unwrap_or_else(|| panic!("{label} has jobs")) {
            let name = name.as_str().unwrap_or_default();
            let mut candidates = Vec::new();
            collect_yaml_strings(&job["runs-on"], &mut candidates);
            collect_yaml_strings(&job["strategy"]["matrix"], &mut candidates);
            for expr in candidates {
                if !expr.contains("vars.") {
                    continue;
                }
                assert!(
                    expr.starts_with(FORK_GUARD) && expr.ends_with(HOSTED_FALLBACK),
                    "{label} job {name} picks its runner from a variable without the fork guard and the hosted fallback: {expr}"
                );
                guarded += 1;
            }
        }
        guarded_per_workflow.insert(label.clone(), guarded);
    }

    assert!(
        guarded_per_workflow.get(".github/workflows/ci.yml").copied().unwrap_or(0) > 0,
        "no ci.yml job reads its runner from a variable any more; update this pin"
    );
    assert!(
        guarded_per_workflow.get(".github/workflows/promotion-order.yml").copied().unwrap_or(0) > 0,
        "promotion-order.yml must guard its runner variable against fork PRs"
    );

    let ci_doc: serde_yaml::Value = serde_yaml::from_str(&repo_file("../.github/workflows/ci.yml")).expect("ci.yml parses");
    let expected_large = format!("{FORK_GUARD}vars.CI_RUNS_ON_LINUX_LARGE {HOSTED_FALLBACK}");
    // The heavy Linux builds read only the large label: deleting it must send
    // them to GitHub-hosted runners, not down to the light jobs' smaller ones.
    for name in ["rust-linux-clippy", "rust-linux-test", "capture-runtime-linux"] {
        let runs_on = ci_doc["jobs"][name]["runs-on"].as_str().unwrap_or_default();
        assert_eq!(
            runs_on, expected_large,
            "{name} runs on CI_RUNS_ON_LINUX_LARGE or GitHub-hosted, nothing else: {runs_on}"
        );
    }
    let video_engine_os = ci_doc["jobs"]["video-engine"]["strategy"]["matrix"]["os"]
        .as_sequence()
        .expect("video-engine declares strategy.matrix.os");
    assert!(
        video_engine_os.iter().any(|entry| entry.as_str() == Some(expected_large.as_str())),
        "video-engine's Linux matrix leg runs on CI_RUNS_ON_LINUX_LARGE or GitHub-hosted, with the fork guard"
    );
    assert_eq!(
        ci_doc["jobs"]["release-deps-linux"]["runs-on"].as_str(),
        Some("ubuntu-22.04"),
        "release-deps-linux proves the packages install on the release image"
    );

    let promo_doc: serde_yaml::Value =
        serde_yaml::from_str(&repo_file("../.github/workflows/promotion-order.yml")).expect("promotion-order.yml parses");
    assert_eq!(
        promo_doc["jobs"]["check-promotion-order"]["runs-on"].as_str(),
        Some(format!("{FORK_GUARD}vars.CI_RUNS_ON_LINUX {HOSTED_FALLBACK}").as_str()),
        "check-promotion-order runs on CI_RUNS_ON_LINUX or GitHub-hosted, with the fork guard"
    );

    // The Linux release build jobs stay on ubuntu-22.04 so shipped .deb/.rpm
    // binaries stay linked against Ubuntu 22.04's glibc (2.35).
    assert_release_linux_builds_stay_on_ubuntu_2204();
}

/// Non-comment lines belonging to a top-level TOML `[section]` header.
fn toml_section<'a>(text: &'a str, header: &str) -> Vec<&'a str> {
    let mut in_section = false;
    let mut out = Vec::new();
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let header_candidate = line.split('#').next().unwrap_or("").trim();
        if header_candidate.starts_with('[') && header_candidate.ends_with(']') {
            in_section = header_candidate == header;
            continue;
        }
        if in_section {
            out.push(line);
        }
    }
    out
}

/// Release builds must never ship Tauri's web inspector (`devtools`) enabled by
/// default: having `'devtools'` on `[dependencies].tauri` exposes DevTools in
/// every production window. DevTools stays behind the opt-in `release-devtools`
/// Cargo feature, and `main.rs` gates `open_devtools()` on `debug_assertions` or
/// that feature.
#[test]
fn release_builds_keep_devtools_off_by_default() {
    let cargo_toml = repo_file("Cargo.toml");

    let deps = toml_section(&cargo_toml, "[dependencies]");
    // Walk the `tauri = { ... }` dependency block only.
    let mut in_tauri_dep = false;
    let mut saw_tauri_dep = false;
    for line in &deps {
        if line.starts_with("tauri =") || line.starts_with("tauri=") {
            in_tauri_dep = true;
            saw_tauri_dep = true;
        }
        if in_tauri_dep {
            assert!(
                !line.contains("\"devtools\"") && !line.contains("'devtools'"),
                "src-tauri/Cargo.toml must not enable `devtools` on `tauri` by default: {line}"
            );
            if line.contains('}') {
                in_tauri_dep = false;
            }
        }
    }
    assert!(saw_tauri_dep, "expected `tauri` entry in [dependencies]");

    let features = toml_section(&cargo_toml, "[features]");
    assert!(
        features.contains(&"release-devtools = [\"tauri/devtools\"]"),
        "expected opt-in `release-devtools = [\"tauri/devtools\"]` feature in [features]"
    );
    for line in &features {
        if line.starts_with("default ") || line.starts_with("default=") {
            assert!(!line.contains("devtools"), "default features must not enable devtools: {line}");
        }
    }

    for lane in ["tauri-staging.yml", "tauri-beta.yml", "tauri-build.yml"] {
        let text = repo_file(&format!("../.github/workflows/{lane}"));
        for line in code_lines(&text) {
            assert!(
                !line.contains("--features") || !line.contains("devtools"),
                "{lane} must not pass a devtools feature: {line}"
            );
        }
    }

    let main_rs = repo_file("src/main.rs");
    let main_lines: Vec<&str> = main_rs.lines().map(str::trim).collect();
    let open_positions: Vec<usize> = main_lines
        .iter()
        .enumerate()
        .filter(|(_, line)| !line.starts_with("//") && line.contains("open_devtools("))
        .map(|(idx, _)| idx)
        .collect();
    assert!(!open_positions.is_empty(), "expected at least one open_devtools() call in src/main.rs");
    for open_pos in open_positions {
        let window_start = open_pos.saturating_sub(4);
        assert!(
            main_lines[window_start..open_pos].contains(&"#[cfg(any(debug_assertions, feature = \"release-devtools\"))]"),
            "open_devtools() at src/main.rs:{} must be gated with #[cfg(any(debug_assertions, feature = \"release-devtools\"))]",
            open_pos + 1
        );
    }
}

/// Dev and test builds omit DWARF debug info (`[profile.dev] debug = false`)
/// and desktop-only `[lib]` builds only `rlib` (no unused mobile `staticlib` /
/// `cdylib` artifacts), keeping `src-tauri/target/` and CI caches compact.
#[test]
fn dev_profile_omits_debug_info_and_lib_is_rlib_only() {
    let cargo_toml = repo_file("Cargo.toml");

    let dev_profile = toml_section(&cargo_toml, "[profile.dev]");
    assert!(
        dev_profile.contains(&"debug = false"),
        "src-tauri/Cargo.toml must set `debug = false` under [profile.dev]"
    );

    let lib = toml_section(&cargo_toml, "[lib]");
    assert!(
        lib.contains(&"crate-type = [\"rlib\"]"),
        "src-tauri/Cargo.toml [lib] must set `crate-type = [\"rlib\"]` only"
    );
    for line in &lib {
        assert!(
            !line.contains("staticlib") && !line.contains("cdylib"),
            "desktop-only [lib] must not emit staticlib/cdylib: {line}"
        );
    }

    let ci = repo_file("../.github/workflows/ci.yml");
    for line in code_lines(&ci) {
        assert!(
            !line.contains("CARGO_PROFILE_DEV_DEBUG"),
            "ci.yml must not override `[profile.dev]` debug setting via CARGO_PROFILE_DEV_DEBUG: {line}"
        );
    }
}

/// Signed release workflows build cleanly without restoring or saving shared build caches
/// while signing credentials are in scope.
#[test]
fn release_workflows_do_not_restore_build_caches() {
    for lane in ["tauri-staging.yml", "tauri-beta.yml", "tauri-build.yml"] {
        let text = repo_file(&format!("../.github/workflows/{lane}"));
        let document: serde_yaml::Value = serde_yaml::from_str(&text).unwrap_or_else(|e| panic!("{lane} parses: {e}"));
        for (job_name, body) in document["jobs"].as_mapping().unwrap_or_else(|| panic!("{lane} has jobs")) {
            for step in body["steps"].as_sequence().into_iter().flatten() {
                let uses = step["uses"].as_str().unwrap_or_default();
                assert!(
                    !uses.starts_with("swatinem/rust-cache@")
                        && !uses.starts_with("actions/cache@")
                        && !uses.starts_with("actions/cache/restore@")
                        && !uses.starts_with("actions/cache/save@"),
                    "{lane} job {job_name:?} must not use build cache action {uses:?}"
                );
                if uses.starts_with("actions/setup-node@") {
                    assert!(
                        step["with"].get("cache").is_none(),
                        "{lane} job {job_name:?} must not enable `cache:` on actions/setup-node"
                    );
                }
            }
        }
    }
}
