//! Bundling of recent application logs for support tickets.
//!
//! When a user opts in while filing a support ticket, the desktop collects the
//! most recent rolling log files (written under `$HOME/.hippius/logs/` by the
//! file appender wired up in `main::init_logging`), scrubs them, joins them into
//! one plain-text file, and uploads it as a ticket attachment — so support staff get info-rich
//! diagnostics without a back-and-forth. The whole flow is best-effort: a
//! missing logs directory or a failed upload must never block ticket creation
//! (see `attach_logs_to_ticket`).
//!
//! Scrubbing has two layers: **secret redaction** (mnemonics, API tokens, JWTs,
//! PEM private keys, labelled `key=value` secrets, 0x-64 hex keys) so no
//! credential leaves the machine, and **identity anonymization** so a shipped
//! bundle can't be tied back to a person — the user's SS58 wallet address, the
//! OS username inside home-directory paths, user file/folder names, and email
//! addresses are all replaced with inert markers. IPFS CIDs are deliberately
//! kept: they carry no identity and are load-bearing for support debugging.
//!
//! The same scrubbing runs when a line is **written** ([`RedactingWriter`],
//! wrapped around the file appender), so nothing unscrubbed ever sits on disk
//! where a backup or another local user could read it. The bundle pass still
//! runs (redaction is idempotent) for files written before this existed.

use crate::error::AppError;
use crate::utils::support::TicketAttachment;
use regex::Regex;
use std::borrow::Cow;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::SystemTime;
use tracing::info;

/// Newest log files to include. Matches the appender's `max_log_files(7)` so a
/// week of daily rotations is the natural upper bound.
const MAX_FILES: usize = 7;
/// Header prepended to a truncated file so support can tell "quiet day" from
/// "we cut 40MB off the front".
const TRUNCATION_NOTICE: &str = "[hippius] earlier lines omitted; this file was truncated to its most recent portion\n";
/// The bundle's name on the ticket. Plain text, because the support API takes
/// a file by its extension and refuses an archive ("Unsupported file
/// extension: .zip"); a `.txt` file is also one any browser opens.
pub(crate) const BUNDLE_FILE_NAME: &str = "hippius-logs.txt";
/// The largest bundle, in bytes, headers and system info included: the
/// largest ticket attachment the server takes today (`MAX_ATTACHMENT_BYTES`
/// in `ticket_attachment_size.rs`, 1 MB). A larger one is refused with HTTP
/// 413 before it reaches the API. Files go in newest first, each one's
/// newest lines kept: a file over what is left is TRUNCATED TO ITS TAIL, not
/// dropped. The incident is at the end of the file,
/// and the day a user files a ticket about is the most likely day to have run
/// long. Dropping it produced the worst outcome available — a bundle that
/// looks complete while missing exactly the day support needs.
const MAX_TOTAL_BYTES: usize = crate::utils::ticket_attachment_size::MAX_ATTACHMENT_BYTES as usize;
/// The name the system info goes under, the first section of every bundle.
const SYSTEM_INFO_NAME: &str = "system-info.txt";

/// Multi-line PEM private-key blocks. Run over the whole file text because a
/// per-line scan cannot see a block that spans many lines. `(?s)` lets `.`
/// match newlines; the lazy `.*?` stops at the first matching `END` line.
static PEM_PRIVATE_KEY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?s)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----").expect("static PEM regex is valid"));

/// Per-line redaction patterns, applied in order. Each entry is
/// `(pattern, replacement)`; `replace_all` runs only when `is_match` first
/// confirms a hit, so a clean line keeps its borrowed `Cow` (no allocation).
static LINE_REDACTORS: LazyLock<Vec<(Regex, &'static str)>> = LazyLock::new(|| {
    vec![
        // BIP-39 mnemonic: a run of 12+ words (each 3-8 letters) joined by
        // single spaces, all lowercase, all Title Case or all capitals: a
        // phrase pasted as "Abandon Ability ..." or in capitals is the same
        // secret. One case per run rather than `(?i)`, which let a run start
        // at a neighbouring word such as the `INFO` level and eat it. Ordinary
        // log prose rarely strings 12 such words together without a digit or
        // punctuation breaking the run, so this favours catching a leaked seed
        // over preserving an unusually word-dense sentence.
        (
            Regex::new(
                r"\b(?:[a-z]{3,8}(?:[ ][a-z]{3,8}){11,}|[A-Z][a-z]{2,7}(?:[ ][A-Z][a-z]{2,7}){11,}|[A-Z]{3,8}(?:[ ][A-Z]{3,8}){11,})\b",
            )
            .expect("mnemonic regex"),
            "[REDACTED_MNEMONIC]",
        ),
        // `key: value` / `key=value` for known secret-bearing keys — redact the
        // value through end of line. The explicit `:`/`=` requirement keeps
        // benign prose that merely mentions the word ("refresh the token soon")
        // intact. The optional quote on either side of the delimiter also covers
        // JSON / `Debug`-formatted forms like {"password":"..."} that a bare
        // `\s*[:=]` missed (audit M-8). `${1}` preserves the original key/case.
        //
        // `share[_-]?token` needs its own alternative: `_` is a word character,
        // so `\btoken\b` can never fire inside `share_token` — and the share
        // commands log exactly that tracing field, so support bundles shipped
        // link capabilities in full. The same boundary rule is what keeps
        // `token_hash` / `token_hash_prefix` loggable, deliberately: the hash
        // is the server's own correlation handle, not the capability.
        (
            Regex::new(
                r#"(?i)\b(authorization|bearer|share[_-]?token|token|api[_-]?key|secret|password|passphrase|seed|mnemonic|private[_-]?key)\b["']?\s*[:=]\s*["']?\S.*"#,
            )
            .expect("labeled-secret regex"),
            "${1}=[REDACTED]",
        ),
        // Bare `Bearer <token>` / `Token <token>` header values (no separator).
        (
            Regex::new(r"(?i)\b(?:bearer|token)\s+[A-Za-z0-9._=+/-]{16,}").expect("bearer regex"),
            "[REDACTED_TOKEN]",
        ),
        // JSON Web Tokens (header.payload[.signature]).
        (
            Regex::new(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*)?").expect("jwt regex"),
            "[REDACTED_TOKEN]",
        ),
        // 0x-prefixed 32-byte hex (private keys / signatures). The exact 64-hex
        // bound avoids nuking shorter hex IDs or IPFS CIDs that aid debugging.
        (Regex::new(r"\b0x[0-9a-fA-F]{64}\b").expect("hex-key regex"), "[REDACTED_KEY]"),
        // ---- identity anonymization (below) -------------------------------
        // These run after the secret passes; the secret tokens above contain no
        // `@`, no 47-48-char base58 run, and no `/Users|home/` prefix, so the two
        // layers never fight. Every replacement token is inert to every pattern
        // here, which is what keeps `redact_log_text` idempotent (proptest pins
        // it). Anonymization favours over-redaction: losing a wallet address from
        // a support log is free, leaking one is not.

        // Email address. Catches the reporter's own address if it ever lands in
        // a log line; ordinary prose has no `@…tld` shape so this is low-noise.
        (
            Regex::new(r"(?i)\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b").expect("email regex"),
            "[REDACTED_EMAIL]",
        ),
        // NOTE: SS58 wallet addresses are handled by `redact_ss58_addresses`,
        // not by a table entry — they need a boundary check the pattern itself
        // cannot express. See that function.
        // Home-directory paths: collapse everything after the `/Users/` or
        // `/home/` root — removing the OS username AND every user file/folder
        // name below it. The tail is non-greedy and ALLOWS internal spaces
        // (sync folders are routinely named "My Drive"), stopping only at a real
        // boundary captured in group 2 and restored verbatim:
        //   ` ident=` → the next `tracing` field, so a sibling like `count=3`
        //               survives instead of being swallowed into the path;
        //   `:`       → a `…/foo.rs:42` line ref keeps its line number;
        //   `"`/`'`   → the closing quote of a `{:?}`-formatted path;
        //   `$`       → end of line.
        // An earlier `[^\s:"']+` tail stopped at the FIRST space, leaking every
        // folder name that followed one; the boundary capture is what closes
        // that hole without eating trailing log context. The `regex` engine is
        // linear-time, so the non-greedy quantifier carries no backtracking
        // cost. Re-running maps `/Users/[REDACTED_PATH]<boundary>` to itself, so
        // idempotence holds.
        (
            Regex::new(r#"(/(?:Users|home)/)[^"'\n]*?( +[A-Za-z_][A-Za-z0-9_]*=|:|["']|$)"#).expect("unix home-path regex"),
            "${1}[REDACTED_PATH]${2}",
        ),
        // Windows equivalent (`C:\Users\name\…`), same boundary handling.
        (
            Regex::new(r#"(?i)([A-Za-z]:\\Users\\)[^"'\n]*?( +[A-Za-z_][A-Za-z0-9_]*=|:|["']|$)"#).expect("windows home-path regex"),
            "${1}[REDACTED_PATH]${2}",
        ),
        // File/folder name as the leaf of a non-home path token (e.g. a temp dir
        // upload `/tmp/report.pdf`). Keeps the separator, drops the name. Bounded
        // to a single path component (`[^/\\…]`) and to a 1-12 char extension so
        // it can't run across separators. Home paths are already collapsed above,
        // so this only catches leaves the home passes didn't reach.
        (
            Regex::new(r#"([/\\])[^/\\\s:"']*\.[A-Za-z0-9]{1,12}\b"#).expect("filename-leaf regex"),
            "${1}[REDACTED_FILENAME]",
        ),
    ]
});

/// Read at most the last `max_bytes` of a UTF-8 text file.
///
/// Seeks rather than reading the whole file, so a runaway multi-hundred-MB log
/// costs one buffer. The seek can land mid-line and mid-UTF-8-sequence, so the
/// bytes are decoded lossily and everything up to the first newline is dropped;
/// what remains starts on a clean line boundary. Returns `None` for a file that
/// can't be read at all, matching the caller's skip-and-continue policy.
fn read_tail_lossy(path: &Path, max_bytes: u64) -> Option<String> {
    use std::io::{Read, Seek, SeekFrom};

    let mut file = std::fs::File::open(path).ok()?;
    let len = file.metadata().ok()?.len();

    if len <= max_bytes {
        let mut buf = Vec::with_capacity(usize::try_from(len).unwrap_or(0));
        file.read_to_end(&mut buf).ok()?;
        return Some(String::from_utf8_lossy(&buf).into_owned());
    }

    file.seek(SeekFrom::Start(len - max_bytes)).ok()?;
    let mut buf = Vec::with_capacity(usize::try_from(max_bytes).unwrap_or(0));
    file.read_to_end(&mut buf).ok()?;
    let text = String::from_utf8_lossy(&buf);

    // Drop the leading partial line; if the window somehow contains no newline
    // the whole thing is one long line, so keep it rather than yielding "".
    let body = text.find('\n').map_or(text.as_ref(), |i| &text[i + 1..]);
    Some(format!("{TRUNCATION_NOTICE}{body}"))
}

/// A run of 47-48 base58 characters — the shape of an SS58 wallet address
/// (32-byte account id + 1-byte network prefix). The length bound is the whole
/// point: IPFS CIDv0 is exactly 46 and CIDv1-base58btc ~49, so both fall
/// outside and survive for debugging while every real address is hit.
///
/// Carries NO boundary assertion; [`redact_ss58_addresses`] applies it.
static SS58_CANDIDATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[1-9A-HJ-NP-Za-km-z]{47,48}").expect("ss58 address regex"));

/// Replace every SS58 wallet address in `line` with `[REDACTED_ADDRESS]`.
///
/// The boundary check lives HERE, against the surrounding bytes, rather than in
/// the pattern — and that is load-bearing twice over:
///
/// 1. `\b` cannot be used: `_` is a word character, so `\b` never matches
///    between an address and an underscore. The sync engine logs its drive
///    identity as `<ss58>_<folder_hash>`, and a real support bundle shipped
///    that composite with the address fully intact while every standalone
///    occurrence on neighbouring lines was correctly redacted.
/// 2. A *consuming* boundary class (`([^0-9A-Za-z]|$)`) cannot be used either.
///    It swallows the separator, and `replace_all` resumes scanning after it —
///    so with two addresses one character apart (`A,B`), the second has no
///    boundary left to match against and escapes ENTIRELY. That is a total
///    leak, not a cosmetic one, and it is how this function was first written.
///
/// Checking offsets against the haystack asserts both boundaries without
/// consuming either, so adjacent addresses are independent. The length bound
/// stays exact: in a 49-char run the greedy match's right boundary fails, the
/// candidate is returned verbatim, and scanning resumes past it — so a CIDv1
/// is never partially eaten.
fn redact_ss58_addresses(line: &str) -> Cow<'_, str> {
    if !SS58_CANDIDATE.is_match(line) {
        return Cow::Borrowed(line);
    }
    let bytes = line.as_bytes();
    SS58_CANDIDATE.replace_all(line, |caps: &regex::Captures<'_>| {
        let m = caps.get(0).expect("group 0 is always present");
        // base58 is ASCII, so byte indexing can never split a character here.
        let left_free = m.start() == 0 || !bytes[m.start() - 1].is_ascii_alphanumeric();
        let right_free = m.end() == bytes.len() || !bytes[m.end()].is_ascii_alphanumeric();
        if left_free && right_free {
            "[REDACTED_ADDRESS]".to_string()
        } else {
            m.as_str().to_string()
        }
    })
}

/// A share token in a URL path: the segment after `/shares/` or
/// `/folder-shares/` (the server's routes) or after `/share/` or
/// `/share/folder/` (the link people open). The token alone opens a link's
/// unencrypted chat preview, and inside a URL it carries no `share_token=`
/// label for the table to catch. Group 1 keeps the route, group 2 is the
/// candidate token.
static SHARE_PATH_TOKEN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(/(?:folder-shares|shares|share)/(?:folder/)?)([A-Za-z0-9._~%-]+)").expect("share path regex"));

/// Route words that follow `/shares/` or `/folder-shares/` and are not a
/// token (`/shares/owner-wraps`, `/folder-shares/by-hash/{hash}`). Kept so
/// support can still read which call failed; the hash after `by-hash` is
/// the server's correlation handle, loggable like `token_hash`.
const SHARE_ROUTE_WORDS: &[&str] = &["owner-wraps", "by-hash", "uploads", "folder"];

/// The secret in a link's fragment: `#k=…` (the key) or `#s=…` (a link
/// secret), `#p=…` / `#sp=…` on a password link.
static SHARE_LINK_FRAGMENT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"#(sp|[kps])=[^\s&"'<>)]+"#).expect("share fragment regex"));

/// Mask share tokens in URL paths and the key in a link's fragment. Runs
/// before the table, so the file-name rule never half-eats a token that
/// holds a dot. Every replacement starts with `[`, which no token can, so a
/// second pass changes nothing.
fn redact_share_links(line: &str) -> Cow<'_, str> {
    let mut current = Cow::Borrowed(line);
    if SHARE_PATH_TOKEN.is_match(&current) {
        let replaced = SHARE_PATH_TOKEN
            .replace_all(&current, |caps: &regex::Captures<'_>| {
                if SHARE_ROUTE_WORDS.contains(&&caps[2]) {
                    caps[0].to_string()
                } else {
                    format!("{}[REDACTED_TOKEN]", &caps[1])
                }
            })
            .into_owned();
        current = Cow::Owned(replaced);
    }
    if SHARE_LINK_FRAGMENT.is_match(&current) {
        current = Cow::Owned(SHARE_LINK_FRAGMENT.replace_all(&current, "#${1}=[REDACTED]").into_owned());
    }
    current
}

/// Resolves the log directory (`$HOME/.hippius/logs`).
fn logs_dir() -> Result<PathBuf, AppError> {
    dirs::home_dir()
        .map(|h| h.join(".hippius").join("logs"))
        .ok_or_else(|| AppError::Other("Could not determine home directory".into()))
}

/// Redacts a single log line, scrubbing any secret or identifying value the
/// patterns recognize (see `LINE_REDACTORS` for the secret + anonymization set).
///
/// Returns `Cow::Borrowed` unchanged when the line is clean (the common case),
/// allocating only when a redaction actually fires.
fn redact_log_line(line: &str) -> Cow<'_, str> {
    let mut current = redact_share_links(line);
    for (re, replacement) in LINE_REDACTORS.iter() {
        if re.is_match(&current) {
            current = Cow::Owned(re.replace_all(&current, *replacement).into_owned());
        }
    }
    // Wallet addresses last. Order is immaterial to the result — no table
    // pattern produces a 47-48 char base58 run, and the home-path passes
    // collapse any address inside a path before this runs (redacting an
    // already-redacted path is a no-op) — so running it here, outside the
    // table, costs nothing and keeps the boundary logic in one place.
    match redact_ss58_addresses(&current) {
        Cow::Borrowed(_) => current,
        Cow::Owned(redacted) => Cow::Owned(redacted),
    }
}

/// Redacts an entire log file's text: a whole-text pass for multi-line PEM
/// private-key blocks, then a per-line pass for single-line secrets.
///
/// Idempotent — running it on already-redacted text yields the same text, since
/// every replacement token (`[REDACTED…]`) is inert to all patterns. Note that
/// line endings are normalized to `\n`.
fn redact_log_text(input: &str) -> String {
    let pem_stripped = PEM_PRIVATE_KEY.replace_all(input, "[REDACTED_PRIVATE_KEY]");

    let mut out = String::with_capacity(pem_stripped.len());
    for line in pem_stripped.lines() {
        out.push_str(&redact_log_line(line));
        out.push('\n');
    }
    out
}

/// Scrub free text from outside (a server's error body) before it goes into
/// an error or a log line: the same funnel as a log line, capped at
/// `max_chars` characters so a whole HTML error page never rides along.
pub(crate) fn redact_untrusted_text(text: &str, max_chars: usize) -> String {
    let mut cut: String = text.chars().take(max_chars).collect();
    if text.chars().nth(max_chars).is_some() {
        cut.push('…');
    }
    let redacted = redact_log_text(&cut);
    redacted.strip_suffix('\n').unwrap_or(&redacted).to_string()
}

/// Redact one formatted event as the file writer receives it, keeping a
/// trailing newline exactly when the input had one.
fn redact_event(text: &str) -> String {
    let redacted = redact_log_text(text);
    if text.ends_with('\n') {
        redacted
    } else {
        redacted.strip_suffix('\n').unwrap_or(&redacted).to_string()
    }
}

/// The log file's writer: every event goes through [`redact_log_text`] before
/// it reaches the file, and the log files are kept readable by this user only.
///
/// It sits between `tracing_appender::non_blocking` and the rolling appender,
/// so the scrub runs on the appender's worker thread, never on the thread that
/// logged. The worker writes each formatted event in one call, which is what
/// lets a multi-line secret (a PEM block) be seen whole.
///
/// The appender creates its files itself, a new one at each daily rotation,
/// with the default mode (0644). So once per UTC day, after the write that may
/// have created that day's file, every log file in `dir` is set to 0600, the
/// same as the database. The first write of a launch does it too, which fixes
/// files left by older builds.
pub struct RedactingWriter<W> {
    inner: W,
    dir: PathBuf,
    secured_on: Option<chrono::NaiveDate>,
}

impl<W> RedactingWriter<W> {
    pub fn new(inner: W, dir: PathBuf) -> Self {
        Self {
            inner,
            dir,
            secured_on: None,
        }
    }

    fn secure_files_once_a_day(&mut self) {
        let today = chrono::Utc::now().date_naive();
        if self.secured_on == Some(today) {
            return;
        }
        self.secured_on = Some(today);
        restrict_log_files(&self.dir);
    }
}

impl<W: Write> Write for RedactingWriter<W> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let text = String::from_utf8_lossy(buf);
        self.inner.write_all(redact_event(&text).as_bytes())?;
        self.secure_files_once_a_day();
        // The whole input was taken, even though a redacted line has a
        // different length; reporting fewer bytes would make the caller write
        // the rest again.
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.inner.flush()
    }
}

/// Set every `hippius*.log` file in `dir` to 0600. Best-effort: logging must
/// never fail because a permission could not be changed (a volume without
/// POSIX permissions, for one).
fn restrict_log_files(dir: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.starts_with("hippius") && name.ends_with(".log") {
                let _ = std::fs::set_permissions(entry.path(), std::fs::Permissions::from_mode(0o600));
            }
        }
    }
    #[cfg(not(unix))]
    let _ = dir;
}

/// The line that opens each file's section in the bundle.
fn section_header(name: &str) -> String {
    format!("===== {name} =====\n")
}

/// `text` as it is when it fits in `max_bytes`, else its newest whole lines
/// that fit after [`TRUNCATION_NOTICE`]. Never longer than `max_bytes` when
/// `max_bytes` holds the notice. Runs on redacted text: redaction can make a
/// line longer (a short email becomes `[REDACTED_EMAIL]`), so the cap is
/// applied to what is actually sent.
fn keep_newest(text: &str, max_bytes: usize) -> Cow<'_, str> {
    if text.len() <= max_bytes {
        return Cow::Borrowed(text);
    }
    let room = max_bytes.saturating_sub(TRUNCATION_NOTICE.len());
    let mut start = text.len() - room;
    while !text.is_char_boundary(start) {
        start += 1;
    }
    // A cut that lands just after a newline is already on a line boundary;
    // anywhere else the partial first line is dropped.
    let tail = &text[start..];
    let body = if text.as_bytes()[start - 1] == b'\n' {
        tail
    } else {
        tail.find('\n').map_or("", |i| &tail[i + 1..])
    };
    Cow::Owned(format!("{TRUNCATION_NOTICE}{body}"))
}

/// Builds the redacted text bundle of the most recent log files in `dir`: one
/// plain-text file, each part under a `===== <file name> =====` line. The
/// first part is `system-info.txt`, carrying `system_info` (build identity —
/// see `diagnostics::bundle_system_info`) so the bundle names the build that
/// produced it even after the startup banner has rotated out; the log files
/// follow, newest first.
///
/// Held in memory, never written to disk: at most [`MAX_TOTAL_BYTES`], and the
/// redacted text then has no temporary copy to clean up.
///
/// `dir` is a parameter (not hard-coded) so the bundling logic is unit-testable
/// against a fixture directory. Returns `Ok(None)` when there is nothing to
/// ship — the directory is absent (fresh install) or no eligible file remained
/// after the size cap — so the caller can skip the upload cleanly; metadata
/// alone is never worth an upload.
fn build_log_bundle(dir: &Path, system_info: &str) -> Result<Option<String>, AppError> {
    if !dir.exists() {
        return Ok(None);
    }

    // (path, mtime, size) for every regular file, newest first.
    let mut entries: Vec<(PathBuf, SystemTime, u64)> = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        entries.push((entry.path(), modified, meta.len()));
    }
    entries.sort_by_key(|e| std::cmp::Reverse(e.1));

    let mut bundle = section_header(SYSTEM_INFO_NAME);
    bundle.push_str(system_info);
    if !bundle.ends_with('\n') {
        bundle.push('\n');
    }

    let mut wrote_any = false;
    for (path, _, _) in entries.into_iter().take(MAX_FILES) {
        let name = path.file_name().map_or_else(|| "log".to_string(), |n| n.to_string_lossy().into_owned());
        // A blank line between parts.
        let header = format!("\n{}", section_header(&name));
        // What is left for this file's text once its header is in. Below the
        // notice's size a truncated file could carry no line at all.
        let room = MAX_TOTAL_BYTES.saturating_sub(bundle.len() + header.len());
        if room <= TRUNCATION_NOTICE.len() {
            break;
        }
        // Read at most what is left, so a runaway file costs one buffer. Skip
        // unreadable files rather than aborting the whole bundle; tracing
        // writes UTF-8, so that only trips on foreign files. A NUL byte is
        // dropped: no log line holds one, and it would make the file read as
        // binary rather than text.
        let Some(raw) = read_tail_lossy(&path, room as u64) else { continue };
        let redacted = redact_log_text(&raw.replace('\0', ""));
        bundle.push_str(&header);
        bundle.push_str(&keep_newest(&redacted, room));
        wrote_any = true;
    }

    // Identity metadata rides along only when log files shipped: on its own
    // it explains nothing, and an upload of pure metadata would read as "logs
    // arrived" on the ticket.
    Ok(wrote_any.then_some(bundle))
}

/// Bundles recent (redacted) logs and uploads them to a support ticket message.
///
/// Best-effort by contract: returns `Ok(None)` when there are no logs to ship.
/// The bundle is built in memory, so no temporary file is left behind on any
/// path, including an upload failure.
/// The frontend calls this after `create_support_ticket`, wrapped in its own
/// error handling so a log-bundle failure never fails the ticket itself.
///
/// Every failure is logged at `warn!` before it is returned. That matters more
/// here than in most commands: the renderer treats this call as best-effort, so
/// without a Rust-side record a failed upload left no trace ANYWHERE — the
/// user believed logs were sent, and the next bundle they sent by hand couldn't
/// explain why the first never arrived.
#[tauri::command]
pub async fn attach_logs_to_ticket(
    state: tauri::State<'_, crate::app_state::AppState>,
    account_id: crate::app_state::SessionAccount,
    ticket_id: String,
) -> Result<Option<TicketAttachment>, AppError> {
    attach_logs_to_ticket_inner(&state, &account_id, &ticket_id).await.inspect_err(|e| {
        tracing::warn!(ticket_id = %ticket_id, error = %e, "Failed to attach logs to support ticket");
    })
}

async fn attach_logs_to_ticket_inner(
    state: &tauri::State<'_, crate::app_state::AppState>,
    account_id: &crate::app_state::SessionAccount,
    ticket_id: &str,
) -> Result<Option<TicketAttachment>, AppError> {
    info!(ticket_id = %ticket_id, "Bundling logs for support ticket");

    // Resolved here rather than taken from the caller: attachments hang off a
    // message, and the create response the frontend used to read it from does
    // not guarantee the `messages` array (see `support::first_message_id`).
    let message_id = crate::utils::support::first_message_id(state, account_id, ticket_id).await?;

    let dir = logs_dir()?;
    let system_info = crate::diagnostics::bundle_system_info();
    // File enumeration, reads, and redaction are blocking; keep them off the
    // async runtime. `build_log_bundle` owns all the blocking work.
    let bundle = tokio::task::spawn_blocking(move || build_log_bundle(&dir, &system_info))
        .await
        .map_err(|e| AppError::Other(format!("Log bundling task failed: {e}")))??;

    let Some(bundle) = bundle else {
        info!("No log files to attach; skipping log upload");
        return Ok(None);
    };

    // Sent as `text/plain`: the type follows the name (see
    // `support::attachment_content_type`).
    let attachment = crate::utils::support::upload_attachment_bytes(
        state,
        account_id,
        ticket_id,
        &message_id.to_string(),
        bundle.into_bytes(),
        BUNDLE_FILE_NAME.to_string(),
    )
    .await?;

    Ok(Some(attachment))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_secret_written_to_the_log_never_reaches_the_file() {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut out = Vec::new();
        {
            let mut w = RedactingWriter::new(&mut out, dir.path().to_path_buf());
            let line = b"2026-12-11 WARN Hippius::auth: refresh failed authorization=Token abcdef0123456789abcdef\n";
            assert_eq!(w.write(line).unwrap(), line.len(), "the whole input is taken");
            w.write_all(b"restored with abandon ability able about above absent absorb abstract absurd abuse access accident\n")
                .unwrap();
        }
        let written = String::from_utf8(out).unwrap();
        assert!(!written.contains("abcdef0123456789abcdef"), "{written}");
        assert!(!written.contains("abandon ability"), "{written}");
        assert!(written.contains("authorization=[REDACTED]"), "{written}");
        assert!(written.contains("[REDACTED_MNEMONIC]"), "{written}");
        assert_eq!(written.matches('\n').count(), 2, "one line per event: {written:?}");
    }

    #[test]
    fn a_pem_block_in_one_event_is_redacted_whole() {
        let event = "key dump:\n-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----\n";
        let out = redact_event(event);
        assert!(!out.contains("MIIEvQ"), "{out}");
        assert!(out.ends_with('\n'));
        assert!(!redact_event("no newline").ends_with('\n'), "a newline is never added");
    }

    #[test]
    fn a_mnemonic_is_redacted_in_any_case() {
        for phrase in [
            "Abandon Ability Able About Above Absent Absorb Abstract Absurd Abuse Access Accident",
            "ABANDON ABILITY ABLE ABOUT ABOVE ABSENT ABSORB ABSTRACT ABSURD ABUSE ACCESS ACCIDENT",
        ] {
            let out = super::redact_log_line(phrase);
            assert_eq!(out, "[REDACTED_MNEMONIC]", "{phrase}");
        }
        // The level beside a phrase survives, and a short run of capitalised
        // words is still ordinary prose.
        let line = "WARN Abandon Ability Able About Above Absent Absorb Abstract Absurd Abuse Access Accident";
        assert_eq!(super::redact_log_line(line), "WARN [REDACTED_MNEMONIC]");
        assert_eq!(
            super::redact_log_line("Sync Completed For Drive Photos"),
            "Sync Completed For Drive Photos"
        );
    }

    #[cfg(unix)]
    #[test]
    fn the_log_files_are_readable_by_this_user_only() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().expect("tempdir");
        let log = dir.path().join("hippius.2026-12-11.log");
        let other = dir.path().join("notes.txt");
        for p in [&log, &other] {
            std::fs::write(p, b"x").unwrap();
            std::fs::set_permissions(p, std::fs::Permissions::from_mode(0o644)).unwrap();
        }
        let mut w = RedactingWriter::new(Vec::new(), dir.path().to_path_buf());
        w.write_all(b"line\n").unwrap();
        let mode = |p: &std::path::Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&log), 0o600);
        assert_eq!(mode(&other), 0o644, "only the app's log files");
    }

    #[test]
    fn untrusted_text_is_capped_and_scrubbed() {
        let body = format!("<html>{}</html> token=eyJhbGciOiJIUzI1NiJ9.payload.sig", "x".repeat(1000));
        let out = redact_untrusted_text(&body, 200);
        assert!(out.chars().count() <= 201, "{}", out.len());
        assert!(out.ends_with('…'));
        let out = redact_untrusted_text("invalid_grant: token=eyJhbGciOiJIUzI1NiJ9.cGF5bG9hZA.c2ln", 200);
        assert!(!out.contains("eyJhbGci"), "{out}");
        assert!(!out.ends_with('\n'));
    }

    use super::*;

    // A valid 12-word BIP-39 mnemonic (all-`a` prefix words from the wordlist).
    const MNEMONIC_12: &str = "abandon ability able about above absent absorb abstract absurd abuse access accident";

    #[test]
    fn redacts_twelve_word_mnemonic() {
        let line = format!("2026-06-08 INFO key import {MNEMONIC_12}");
        let out = redact_log_line(&line);
        assert!(out.contains("[REDACTED_MNEMONIC]"), "got: {out}");
        assert!(!out.contains("abandon"), "mnemonic leaked: {out}");
        assert!(out.contains("INFO"), "non-secret context should survive: {out}");
    }

    #[test]
    fn redacts_twenty_four_word_mnemonic() {
        let m24 = format!("{MNEMONIC_12} {MNEMONIC_12}");
        let out = redact_log_line(&m24);
        assert!(out.contains("[REDACTED_MNEMONIC]"), "got: {out}");
        assert!(!out.contains("abandon"), "mnemonic leaked: {out}");
    }

    #[test]
    fn redacts_authorization_token() {
        let line = "DEBUG header Authorization: Token eyJabc123.def456.ghi789tail";
        let out = redact_log_line(line);
        assert!(!out.contains("eyJabc123"), "token leaked: {out}");
        assert!(out.contains("[REDACTED]"), "expected redaction marker: {out}");
    }

    #[test]
    fn redacts_password_key_value() {
        let line = "config password=hunter2supersecret loaded ok";
        let out = redact_log_line(line);
        assert!(!out.contains("hunter2supersecret"), "password leaked: {out}");
        assert!(out.contains("password=[REDACTED]"), "got: {out}");
    }

    #[test]
    fn redacts_json_and_quoted_secret_forms() {
        // The quote between key and `:` previously bypassed the labeled-secret
        // regex (audit M-8). Cover JSON and single-quoted Debug-style forms.
        for line in [
            r#"{"password":"hunter2supersecret"}"#,
            r#"{"apiKey":"sk_live_abc123def456"}"#,
            "'token':'abc123def456ghi'",
        ] {
            let out = redact_log_line(line);
            assert!(!out.contains("hunter2supersecret"), "json password leaked: {out}");
            assert!(!out.contains("sk_live_abc123def456"), "json apiKey leaked: {out}");
            assert!(!out.contains("abc123def456ghi"), "quoted token leaked: {out}");
            assert!(out.contains("[REDACTED]"), "expected redaction in: {out}");
        }
    }

    #[test]
    fn redacts_share_token_field() {
        // `\btoken\b` cannot fire inside `share_token` (`_` is a word char), so
        // tracing lines like `warn!(share_token = %share_token, ...)` shipped
        // the link capability in full until the dedicated alternative landed.
        for line in [
            "WARN revoke_share failed share_token=AbCd12-efGh34_ijKl56 status=404",
            r#"{"shareToken":"AbCd12efGh34ijKl56"}"#,
            "DEBUG minted share-token: AbCd12efGh34ijKl56",
        ] {
            let out = redact_log_line(line);
            assert!(!out.contains("AbCd12"), "share token leaked: {out}");
            assert!(out.contains("[REDACTED]"), "expected redaction marker: {out}");
        }
    }

    #[test]
    fn preserves_token_hash_fields() {
        // The token HASH is deliberately loggable — it is the server's own
        // correlation handle (request logs carry the same prefix), never the
        // capability. The `\b` boundary that misses `share_token` is the same
        // one that keeps these intact; pin that so a broadened alternation
        // doesn't start eating the one identifier support can join on.
        for line in [
            "WARN compensating folder-share revoke failed token_hash_prefix=af1349b9f5f9a1a6",
            "INFO listing row token_hash=af1349b9f5f9a1a6a0404dea36dcc949 resolvable=false",
        ] {
            let out = redact_log_line(line);
            assert_eq!(out, line, "token_hash must survive redaction: {out}");
        }
    }

    #[test]
    fn redacts_share_tokens_inside_urls() {
        // A reqwest error renders its URL, and a share route carries the
        // token in the path with no `share_token=` label in front of it.
        for (line, kept) in [
            (
                "WARN share settings not sent error=HCFS client error: insights failed: error sending request for url (https://api.hippius.com/v1/shares/AbCd12efGh34ijKl56/insights)",
                "/v1/shares/[REDACTED_TOKEN]/insights",
            ),
            (
                "WARN preview error=PUT https://api.hippius.com/v1/shares/AbCd12efGh34.ijKl56/preview failed",
                "/v1/shares/[REDACTED_TOKEN]/preview",
            ),
            (
                "INFO revoked https://api.hippius.com/v1/folder-shares/AbCd12efGh34ijKl56",
                "/v1/folder-shares/[REDACTED_TOKEN]",
            ),
            (
                "INFO link https://console.hippius.com/share/AbCd12efGh34ijKl56",
                "/share/[REDACTED_TOKEN]",
            ),
            (
                "INFO link https://console.hippius.com/share/folder/AbCd12efGh34ijKl56",
                "/share/folder/[REDACTED_TOKEN]",
            ),
            // Links mint at the Drive web app now; the console ones above are
            // links made before.
            ("INFO link https://drive.hippius.com/share/AbCd12efGh34ijKl56", "/share/[REDACTED_TOKEN]"),
            (
                "INFO link https://drive.hippicode.com/share/folder/AbCd12efGh34ijKl56",
                "/share/folder/[REDACTED_TOKEN]",
            ),
        ] {
            let out = redact_log_line(line);
            assert!(!out.contains("AbCd12"), "share token leaked: {out}");
            assert!(out.contains(kept), "expected {kept} in: {out}");
        }
    }

    #[test]
    fn redacts_the_key_in_a_share_links_fragment() {
        for line in [
            "INFO copied https://console.hippius.com/share/tok#k=SecretKeyMaterial123",
            "INFO copied https://console.hippius.com/share/tok#p=SaltAndWrappedKey456 next=1",
            // Link-secret links (hcfs#665 folders, #1253 files).
            "INFO copied https://console.hippius.com/share/tok#s=SecretKeyMaterial123",
            "INFO copied https://console.hippius.com/share/folder/tok#sp=SaltAndWrappedKey456",
            "INFO copied https://drive.hippius.com/share/tok#k=SecretKeyMaterial123",
        ] {
            let out = redact_log_line(line);
            assert!(
                !out.contains("SecretKeyMaterial") && !out.contains("SaltAndWrappedKey"),
                "link key leaked: {out}"
            );
            assert!(out.contains("=[REDACTED]"), "expected a redaction marker: {out}");
        }
        let out = redact_log_line("INFO copied https://console.hippius.com/share/tok#p=SaltAndWrappedKey456 next=1");
        assert!(out.ends_with(" next=1"), "the next field must survive: {out}");
    }

    #[test]
    fn keeps_share_route_words_that_are_not_tokens() {
        // (The host is eaten by the file-name rule, which reads `api.hippius.com`
        // as a file; only the route matters here.)
        for (line, route) in [
            (
                "WARN owner wraps not synced: GET /v1/shares/owner-wraps failed",
                "/v1/shares/owner-wraps failed",
            ),
            (
                "WARN revoke failed: POST /v1/folder-shares/by-hash/af1349b9f5f9a1a6 status=500",
                "/v1/folder-shares/by-hash/af1349b9f5f9a1a6 status=500",
            ),
            (
                "WARN upload failed: POST /v1/folder-shares/uploads status=500",
                "/v1/folder-shares/uploads status=500",
            ),
            ("INFO listing GET /v1/shares?limit=50", "/v1/shares?limit=50"),
        ] {
            let out = redact_log_line(line);
            assert!(out.contains(route), "route words must survive: {out}");
        }
    }

    #[test]
    fn redacts_hex_private_key() {
        let key = "0x".to_string() + &"a1b2c3d4".repeat(8); // 0x + 64 hex chars
        let line = format!("signing with {key} now");
        let out = redact_log_line(&line);
        assert!(out.contains("[REDACTED_KEY]"), "got: {out}");
        assert!(!out.contains("a1b2c3d4a1b2"), "key leaked: {out}");
    }

    #[test]
    fn redacts_pem_private_key_block() {
        let text = "before\n-----BEGIN PRIVATE KEY-----\nMIIBVgIBADANBg\nkqhkiG9w0BAQEFAA==\n-----END PRIVATE KEY-----\nafter";
        let out = redact_log_text(text);
        assert!(out.contains("[REDACTED_PRIVATE_KEY]"), "got: {out}");
        assert!(!out.contains("MIIBVgIBADAN"), "key body leaked: {out}");
        assert!(out.contains("before") && out.contains("after"), "surrounding text should survive: {out}");
    }

    #[test]
    fn redacts_ss58_wallet_address() {
        // Substrate's well-known public Alice address (48-char base58).
        let addr = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
        let line = format!("INFO auth: refreshed token for {addr}");
        let out = redact_log_line(&line);
        assert!(out.contains("[REDACTED_ADDRESS]"), "got: {out}");
        assert!(!out.contains("5Grwva"), "address leaked: {out}");
        assert!(out.contains("INFO auth"), "context should survive: {out}");
    }

    #[test]
    fn redacts_ss58_joined_to_a_folder_hash_by_underscore() {
        // The leak this boundary change fixes. `sync::drive::lifecycle` logs the
        // drive identity as `<ss58>_<folder_hash>`; `_` is a word character, so
        // the previous `\b`-anchored pattern never fired and a shipped support
        // bundle carried the user's wallet address in full.
        let addr = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
        for line in [
            format!("INFO Hippius::sync::drive::lifecycle: Drive unlocked, user_id: {addr}_6a6dd9c67ff2e846"),
            format!("INFO Hippius::sync::drive::lifecycle: Sync initialized label=12mai user_id={addr}_6a6dd9c67ff2e846"),
        ] {
            let out = redact_log_line(&line);
            assert!(!out.contains("5Grwva"), "address leaked: {out}");
            assert!(out.contains("[REDACTED_ADDRESS]_6a6dd9c67ff2e846"), "got: {out}");
        }
    }

    #[test]
    fn redacts_ss58_against_every_neighbouring_delimiter() {
        // Boundary sweep: the classes must fire at line start/end and against
        // each delimiter the loggers actually produce around an address.
        let addr = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
        for line in [
            addr.to_string(),
            format!("account={addr}"),
            format!("\"{addr}\""),
            format!("{addr}_suffix"),
            format!("prefix_{addr}"),
            format!("[{addr}]"),
            format!("for {addr}."),
        ] {
            let out = redact_log_line(&line);
            assert!(!out.contains("5Grwva"), "address leaked from {line:?}: {out}");
            assert!(out.contains("[REDACTED_ADDRESS]"), "no marker for {line:?}: {out}");
        }
    }

    #[test]
    fn redacts_both_addresses_separated_by_a_single_character() {
        // Consume-and-restore boundaries mean `replace_all` resumes scanning
        // AFTER the separator, so the next address has no boundary character
        // left to match against and escapes entirely. A support bundle logging
        // two addresses on one line would ship the second in full.
        let a = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
        let b = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty";
        for sep in [" ", ",", "_", "/"] {
            let line = format!("transfer {a}{sep}{b} done");
            let out = redact_log_line(&line);
            assert!(!out.contains("5Grwva"), "first address leaked with sep {sep:?}: {out}");
            assert!(!out.contains("5FHneW"), "second address leaked with sep {sep:?}: {out}");
        }
    }

    #[test]
    fn preserves_ipfs_cid() {
        // CIDv0 is exactly 46 chars — outside the 47-48 address bound, so a CID
        // (no identity, useful for support) must pass through untouched.
        let cid = "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG";
        assert_eq!(cid.len(), 46, "test fixture must be a real 46-char CIDv0");
        let line = format!("INFO pinned content {cid} ok");
        let out = redact_log_line(&line);
        assert_eq!(out, line, "IPFS CID must not be redacted: {out}");
    }

    #[test]
    fn preserves_longer_base58_run_than_an_address() {
        // The length bound must stay exact under the new boundary classes: a
        // 49-char base58 run (CIDv1-base58btc shape) must not have 48 of its
        // chars eaten, whether it sits at line edges or between delimiters.
        let cid = "z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK";
        let long: String = std::iter::repeat_n('a', 49 - cid.len()).chain(cid.chars()).collect();
        assert_eq!(long.len(), 49, "test fixture must be a 49-char base58 run");
        for line in [long.clone(), format!("INFO cid {long} ok"), format!("cid={long}")] {
            let out = redact_log_line(&line);
            assert_eq!(out, line, "a 49-char run must pass through untouched: {out}");
        }
    }

    #[test]
    fn redacts_email_address() {
        let line = "WARN bounce sending to ourovorosio@gmail.com failed";
        let out = redact_log_line(line);
        assert!(out.contains("[REDACTED_EMAIL]"), "got: {out}");
        assert!(!out.contains("ourovorosio"), "email leaked: {out}");
    }

    #[test]
    fn redacts_macos_home_username_and_tail() {
        let line = r#"INFO sync folder added path="/Users/georgiosdelkos/Documents/TopSecret/plan.pdf""#;
        let out = redact_log_line(line);
        assert!(!out.contains("georgiosdelkos"), "username leaked: {out}");
        assert!(!out.contains("TopSecret"), "folder name leaked: {out}");
        assert!(!out.contains("plan.pdf"), "file name leaked: {out}");
        assert!(out.contains("/Users/[REDACTED_PATH]"), "expected collapsed home path: {out}");
    }

    #[test]
    fn redacts_linux_home_path() {
        let line = "DEBUG master mnemonic at /home/alice/.hippius/master_enc_mnemonic.json";
        let out = redact_log_line(line);
        assert!(!out.contains("alice"), "username leaked: {out}");
        assert!(out.contains("/home/[REDACTED_PATH]"), "got: {out}");
    }

    #[test]
    fn redacts_windows_home_path() {
        let line = r"ERROR open C:\Users\Bob\AppData\hippius.db failed";
        let out = redact_log_line(line);
        assert!(!out.contains("Bob"), "username leaked: {out}");
        assert!(out.contains(r"C:\Users\[REDACTED_PATH]"), "got: {out}");
    }

    #[test]
    fn redacts_filename_in_nonhome_path() {
        let line = "INFO bundling /tmp/quarterly-report.pdf for upload";
        let out = redact_log_line(line);
        assert!(!out.contains("quarterly-report"), "file name leaked: {out}");
        assert!(out.contains("/tmp/[REDACTED_FILENAME]"), "got: {out}");
    }

    #[test]
    fn home_path_line_ref_keeps_line_number() {
        // The `:` boundary stops the home-path match so a `path:line` style ref
        // keeps its line number, which is what makes such a hit worth shipping.
        let line = "WARN failed at /home/alice/work:128";
        let out = redact_log_line(line);
        assert!(!out.contains("alice"), "username leaked: {out}");
        assert!(out.contains(":128"), "line number should survive: {out}");
    }

    #[test]
    fn redacts_home_folder_names_containing_spaces() {
        // The leak the boundary capture fixes: a tail char class that stopped at
        // the first space left every later folder name exposed. Unquoted, EOL.
        let line = "INFO sync folder added path=/Users/bob/My Secret Project/notes";
        let out = redact_log_line(line);
        assert!(!out.contains("bob"), "username leaked: {out}");
        assert!(!out.contains("Secret"), "folder name leaked: {out}");
        assert!(!out.contains("notes"), "leaf folder leaked: {out}");
        assert!(out.contains("/Users/[REDACTED_PATH]"), "got: {out}");
    }

    #[test]
    fn home_path_preserves_following_tracing_field() {
        // The ` ident=` boundary keeps a sibling structured field rather than
        // swallowing it into the path — the cost of allowing spaces in the tail.
        let line = "INFO done path=/Users/bob/My Drive/x count=3 ok=true";
        let out = redact_log_line(line);
        assert!(!out.contains("bob") && !out.contains("Drive"), "path leaked: {out}");
        assert!(out.contains("count=3"), "sibling field swallowed: {out}");
        assert!(out.contains("ok=true"), "sibling field swallowed: {out}");
    }

    #[test]
    fn redacts_quoted_home_path_with_spaces() {
        // `{:?}` formatting wraps the path in quotes; the closing quote bounds
        // the redaction losslessly even with spaces inside.
        let line = r#"DEBUG opening "/Users/bob/My Secret/plan.pdf" now"#;
        let out = redact_log_line(line);
        assert!(
            !out.contains("bob") && !out.contains("Secret") && !out.contains("plan.pdf"),
            "leak: {out}"
        );
        assert!(out.contains(r#""/Users/[REDACTED_PATH]""#), "got: {out}");
        assert!(out.contains("now"), "trailing context after the quote should survive: {out}");
    }

    #[test]
    fn redacts_windows_home_path_with_spaces() {
        let line = r"ERROR open C:\Users\Bob\My Documents\budget.xlsx failed";
        let out = redact_log_line(line);
        assert!(
            !out.contains("Bob") && !out.contains("Documents") && !out.contains("budget"),
            "leak: {out}"
        );
        assert!(out.contains(r"C:\Users\[REDACTED_PATH]"), "got: {out}");
    }

    #[test]
    fn clean_line_is_borrowed_and_unchanged() {
        let line = "2026-06-08T10:00:00Z INFO hippius: started sync for three drives";
        let out = redact_log_line(line);
        assert!(matches!(out, Cow::Borrowed(_)), "clean line must not allocate");
        assert_eq!(out, line);
    }

    #[test]
    fn ordinary_prose_is_not_over_redacted() {
        let line = "INFO uploaded file report.pdf to drive Documents and finished cleanly";
        let out = redact_log_line(line);
        assert_eq!(out, line, "ordinary log prose must pass through unchanged");
    }

    #[test]
    fn empty_dir_returns_none() {
        let dir = tempfile::tempdir().expect("tempdir");
        // Non-empty metadata proves system info alone never creates a bundle.
        let bundle = build_log_bundle(dir.path(), "version: 1.2.3\n").expect("bundle");
        assert!(bundle.is_none(), "empty dir should yield no bundle");
    }

    #[test]
    fn missing_dir_returns_none() {
        let dir = tempfile::tempdir().expect("tempdir");
        let missing = dir.path().join("does-not-exist");
        let bundle = build_log_bundle(&missing, "version: 1.2.3\n").expect("bundle");
        assert!(bundle.is_none(), "missing dir should yield no bundle");
    }

    /// Write `contents` to `dir/name`, stamped `age_secs` seconds in the past,
    /// so which file is newest does not depend on how fast the test runs.
    fn write_log(dir: &Path, name: &str, contents: &str, age_secs: u64) {
        let path = dir.join(name);
        std::fs::write(&path, contents).expect("write log");
        let file = std::fs::File::options().write(true).open(&path).expect("open log");
        file.set_modified(SystemTime::now() - std::time::Duration::from_secs(age_secs))
            .expect("set mtime");
    }

    /// The `===== <name> =====` headers of a bundle, in order.
    fn headers(bundle: &str) -> Vec<&str> {
        bundle.lines().filter_map(|l| l.strip_prefix("===== ")?.strip_suffix(" =====")).collect()
    }

    #[test]
    fn the_bundle_is_one_redacted_text_file_with_a_header_per_file() {
        let dir = tempfile::tempdir().expect("tempdir");
        write_log(dir.path(), "hippius.2026-06-08.log", &format!("INFO ok\nimport {MNEMONIC_12}\n"), 0);
        write_log(dir.path(), "hippius.2026-06-07.log", "INFO previous day\n", 3600);

        let bundle = build_log_bundle(dir.path(), "version: 1.2.3\n")
            .expect("bundle")
            .expect("expected a bundle");
        // System info first, then the log files newest first, each part
        // under its own header and a blank line between parts.
        assert_eq!(
            headers(&bundle),
            ["system-info.txt", "hippius.2026-06-08.log", "hippius.2026-06-07.log"],
            "{bundle}"
        );
        assert!(
            bundle.starts_with("===== system-info.txt =====\nversion: 1.2.3\n\n===== hippius.2026-06-08.log =====\nINFO ok\n"),
            "{bundle}"
        );
        assert!(bundle.ends_with("===== hippius.2026-06-07.log =====\nINFO previous day\n"), "{bundle}");
        assert!(!bundle.contains("abandon"), "mnemonic leaked into the bundle: {bundle}");
        assert!(bundle.contains("[REDACTED_MNEMONIC]"), "redaction missing from the bundle: {bundle}");
        assert!(!bundle.contains('\0'), "the bundle is text");
    }

    #[test]
    fn every_secret_the_redaction_tests_cover_is_gone_from_the_bundle() {
        // The same scrub as a single line (the tests above), through the file
        // path: nothing in a log file reaches the ticket unredacted.
        let dir = tempfile::tempdir().expect("tempdir");
        let key = "0x".to_string() + &"a1b2c3d4".repeat(8);
        let log = format!(
            "INFO import {MNEMONIC_12}\n\
             DEBUG header Authorization: Token eyJabc123.def456.ghi789tail\n\
             WARN revoke_share failed share_token=AbCd12-efGh34_ijKl56 status=404\n\
             INFO signing with {key} now\n\
             INFO auth: refreshed token for 5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY\n\
             WARN bounce sending to ourovorosio@gmail.com failed\n\
             INFO sync folder added path=/Users/georgiosdelkos/My Secret Project/notes\n\
             before\n-----BEGIN PRIVATE KEY-----\nMIIBVgIBADANBg\n-----END PRIVATE KEY-----\nafter\n"
        );
        write_log(dir.path(), "hippius.log", &log, 0);

        let bundle = build_log_bundle(dir.path(), "").expect("bundle").expect("expected a bundle");
        for leaked in [
            "abandon",
            "eyJabc123",
            "AbCd12",
            "a1b2c3d4a1b2",
            "5Grwva",
            "ourovorosio",
            "georgiosdelkos",
            "Secret Project",
            "MIIBVgIBADAN",
        ] {
            assert!(!bundle.contains(leaked), "{leaked} leaked: {bundle}");
        }
        assert_eq!(
            bundle,
            format!("===== system-info.txt =====\n\n===== hippius.log =====\n{}", redact_log_text(&log))
        );
    }

    #[test]
    fn an_oversized_file_keeps_its_newest_lines_within_the_cap() {
        // The incident is at the END of a runaway log, and the day a user files
        // a ticket about is the likeliest day to be oversized. Dropping it
        // shipped a bundle that looked complete while missing that day.
        let dir = tempfile::tempdir().expect("tempdir");
        let mut big = String::from("INFO oldest line that must not survive\n");
        while big.len() <= MAX_TOTAL_BYTES {
            big.push_str("INFO filler line\n");
        }
        big.push_str("ERROR the incident we actually need\n");
        write_log(dir.path(), "hippius.big.log", &big, 0);
        write_log(dir.path(), "hippius.small.log", "INFO small\n", 3600);

        let bundle = build_log_bundle(dir.path(), "version: 1.2.3\n")
            .expect("bundle")
            .expect("expected a bundle");
        assert!(bundle.len() <= MAX_TOTAL_BYTES, "{} bytes", bundle.len());
        // The newest file takes the room; an older one past the cap is left out.
        assert_eq!(headers(&bundle), ["system-info.txt", "hippius.big.log"]);
        let big_part = bundle.split("===== hippius.big.log =====\n").nth(1).expect("big part");
        assert!(big_part.starts_with(TRUNCATION_NOTICE), "truncation must be announced");
        assert!(big_part.ends_with("ERROR the incident we actually need\n"), "the tail is the whole point");
        assert!(!big_part.contains("oldest line that must not survive"), "the head should be cut");
        for line in big_part.lines().skip(1) {
            assert!(
                matches!(line, "INFO filler line" | "ERROR the incident we actually need"),
                "partial line {line:?}"
            );
        }
    }

    #[test]
    fn newer_files_go_in_whole_before_an_older_one_is_cut() {
        let dir = tempfile::tempdir().expect("tempdir");
        write_log(dir.path(), "hippius.today.log", "INFO today\n", 0);
        let older = "INFO older filler line\n".repeat(MAX_TOTAL_BYTES / 10);
        write_log(dir.path(), "hippius.older.log", &older, 3600);

        let bundle = build_log_bundle(dir.path(), "").expect("bundle").expect("expected a bundle");
        assert!(bundle.len() <= MAX_TOTAL_BYTES, "{} bytes", bundle.len());
        assert_eq!(headers(&bundle), ["system-info.txt", "hippius.today.log", "hippius.older.log"]);
        assert!(
            bundle.contains("===== hippius.today.log =====\nINFO today\n"),
            "the newest file goes in whole"
        );
        assert!(bundle.contains(&format!("===== hippius.older.log =====\n{TRUNCATION_NOTICE}")));
    }

    #[test]
    fn the_cap_holds_when_redaction_makes_lines_longer() {
        // A short email becomes the longer `[REDACTED_EMAIL]`, so a file read
        // to exactly the room left grows past it once redacted.
        let dir = tempfile::tempdir().expect("tempdir");
        let line = "x a@b.co\n";
        write_log(dir.path(), "hippius.log", &line.repeat(MAX_TOTAL_BYTES / line.len() + 10), 0);

        let bundle = build_log_bundle(dir.path(), "").expect("bundle").expect("expected a bundle");
        assert!(bundle.len() <= MAX_TOTAL_BYTES, "{} bytes", bundle.len());
        assert!(!bundle.contains("a@b.co"), "email leaked");
        assert!(bundle.ends_with("x [REDACTED_EMAIL]\n"), "the newest line survives");
    }

    #[test]
    fn keep_newest_cuts_on_a_line_and_char_boundary() {
        assert_eq!(keep_newest("short\n", 100), "short\n", "text that fits is untouched");

        // The cut lands three bytes before the last line: the partial line
        // goes, the last one stays whole.
        let text = format!("{}third line\n", "older line\n".repeat(20));
        let max = TRUNCATION_NOTICE.len() + "third line\n".len() + 3;
        let out = keep_newest(&text, max);
        assert_eq!(out, format!("{TRUNCATION_NOTICE}third line\n"));
        assert!(out.len() <= max);

        // A cut at every byte, inside a multi-byte character too, neither
        // panics nor goes past the cap, and keeps only the text's own end.
        let text = format!("{}last é\n", "ééééééééé\n".repeat(20));
        for max in TRUNCATION_NOTICE.len()..=text.len() {
            let out = keep_newest(&text, max);
            assert!(out.len() <= max, "{max}: {out:?}");
            let body = out.strip_prefix(TRUNCATION_NOTICE).unwrap_or(&out);
            assert!(text.ends_with(body), "{max}: {out:?}");
        }
    }

    #[test]
    fn tail_starts_on_a_clean_line_boundary() {
        // The seek lands mid-line by construction; a partial first line would
        // read as a corrupt log entry.
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("t.log");
        std::fs::write(&path, "AAAA-partial-line\nBBBB\nCCCC\n").expect("write");

        // 12 bytes lands inside the "BBBB" region, after the first newline.
        let tail = read_tail_lossy(&path, 12).expect("tail");
        assert!(tail.starts_with(TRUNCATION_NOTICE), "truncation must be announced: {tail:?}");
        let body = tail.strip_prefix(TRUNCATION_NOTICE).expect("notice prefix");
        assert!(!body.contains("partial-line"), "partial head line leaked: {body:?}");
        assert!(body.contains("CCCC"), "newest content must survive: {body:?}");
        for line in body.lines() {
            assert!(matches!(line, "BBBB" | "CCCC"), "unexpected fragment {line:?}");
        }
    }

    #[test]
    fn small_file_is_read_whole_without_a_truncation_notice() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("t.log");
        std::fs::write(&path, "INFO one\nINFO two\n").expect("write");
        let out = read_tail_lossy(&path, MAX_TOTAL_BYTES as u64).expect("tail");
        assert_eq!(out, "INFO one\nINFO two\n", "an under-cap file must be untouched");
    }

    #[test]
    fn at_most_max_files_go_in() {
        let dir = tempfile::tempdir().expect("tempdir");
        let chunk = "INFO x\n".repeat(1024);
        for i in 0..9 {
            write_log(dir.path(), &format!("hippius.{i}.log"), &chunk, i * 60);
        }
        let bundle = build_log_bundle(dir.path(), "").expect("bundle").expect("expected a bundle");
        // The newest seven, newest first, after the system info.
        let names: Vec<String> = (0..MAX_FILES).map(|i| format!("hippius.{i}.log")).collect();
        let mut expected = vec!["system-info.txt"];
        expected.extend(names.iter().map(String::as_str));
        assert_eq!(headers(&bundle), expected);
    }

    #[test]
    fn the_upload_is_a_text_file() {
        assert_eq!(BUNDLE_FILE_NAME, "hippius-logs.txt");
        assert_eq!(crate::utils::support::attachment_content_type(BUNDLE_FILE_NAME), "text/plain");
    }

    proptest::proptest! {
        /// Redaction is idempotent: a second pass over already-redacted text is
        /// a no-op. The generator covers printable ASCII plus newlines — the
        /// shape real log text takes.
        #[test]
        fn redaction_is_idempotent(s in "[ -~\n]{0,300}") {
            let once = redact_log_text(&s);
            let twice = redact_log_text(&once);
            proptest::prop_assert_eq!(once, twice);
        }
    }
}
