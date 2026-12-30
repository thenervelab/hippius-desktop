//! Who is on the other end of the Finder bridge socket (macOS).
//!
//! The socket is 0600 in a 0700 directory, so only processes running as this
//! user can connect, but that is every app the user runs. A message on it
//! parks a path and opens the share chooser for it, so any of those apps
//! could make Hippius ask "share this file?" about a file the user never
//! picked. This module checks that the connecting process is code signed by
//! the same Apple team as this app (the Finder extension is ours), using the
//! peer's audit token, which a reused process id cannot fake.
//!
//! A build that is not signed by a team (a local `cargo build`, `tauri dev`,
//! an ad-hoc signed DMG) has nothing to compare against, so it accepts every
//! peer and says so once in the log: Finder integration keeps working while
//! developing, and only signed releases enforce.

use core_foundation::base::TCFType;
use core_foundation::data::CFData;
use security_framework::os::macos::code_signing::{Flags, GuestAttributes, SecCode, SecRequirement};
use std::os::fd::RawFd;

/// What the accept loop does with a connection.
#[derive(Debug, PartialEq, Eq)]
pub enum PeerVerdict {
    /// Signed by this app's team.
    Trusted,
    /// This build has no team to compare with; accepted (see module docs).
    Unchecked,
    /// Not ours, or not checkable: the connection is dropped.
    Refused(String),
}

/// This app's own team, from the signature `capture::permission_flow` reads
/// once per launch.
fn own_team() -> Option<&'static str> {
    static WARNED: std::sync::Once = std::sync::Once::new();
    let team = crate::capture::permission_flow::current_signature().team_id.as_deref();
    if team.is_none() {
        WARNED.call_once(|| {
            tracing::warn!("finder bridge: this build is not signed by a team, so socket peers are not checked");
        });
    }
    team
}

/// The peer's audit token (`LOCAL_PEERTOKEN`), as the 32 bytes Security
/// takes for `kSecGuestAttributeAudit`.
fn peer_audit_token(fd: RawFd) -> Result<[u8; 32], String> {
    let mut token = [0u8; 32];
    let mut len = token.len() as libc::socklen_t;
    // SAFETY: `token` is a writable buffer of `len` bytes, and `fd` is a
    // connected socket the caller keeps open for the duration of the call.
    let rc = unsafe { libc::getsockopt(fd, libc::SOL_LOCAL, libc::LOCAL_PEERTOKEN, token.as_mut_ptr().cast(), &raw mut len) };
    if rc != 0 || len as usize != token.len() {
        return Err(format!("no audit token for the peer: {}", std::io::Error::last_os_error()));
    }
    Ok(token)
}

/// Whether the process behind `fd` is validly signed by `team`.
fn peer_signed_by(fd: RawFd, team: &str) -> Result<(), String> {
    let token = CFData::from_buffer(&peer_audit_token(fd)?);
    let mut attrs = GuestAttributes::new();
    attrs.set_audit_token(token.as_concrete_TypeRef());
    let code = SecCode::copy_guest_with_attribues(None, &attrs, Flags::NONE).map_err(|e| format!("peer code not found: {e}"))?;
    let requirement: SecRequirement = requirement_for_team(team).parse().map_err(|e| format!("bad requirement: {e}"))?;
    code.check_validity(Flags::NONE, &requirement)
        .map_err(|e| format!("peer is not signed by this app's team: {e}"))
}

/// A Developer ID or Apple-issued signature whose leaf certificate names
/// `team`. Only team identifiers that are what Apple issues (ten uppercase
/// letters or digits) are put into the requirement text.
fn requirement_for_team(team: &str) -> String {
    let team: String = team.chars().filter(char::is_ascii_alphanumeric).collect();
    format!("anchor apple generic and certificate leaf[subject.OU] = \"{team}\"")
}

/// The decision, apart from the system calls, so it can be pinned.
fn decide(own_team: Option<&str>, check: impl FnOnce(&str) -> Result<(), String>) -> PeerVerdict {
    match own_team {
        None => PeerVerdict::Unchecked,
        Some(team) => match check(team) {
            Ok(()) => PeerVerdict::Trusted,
            Err(why) => PeerVerdict::Refused(why),
        },
    }
}

/// Check the process connected on `fd`. Blocking (the signature check reads
/// the peer's code from disk): call it off the async runtime.
pub fn verify(fd: RawFd) -> PeerVerdict {
    decide(own_team(), |team| peer_signed_by(fd, team))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::fd::AsRawFd;

    #[test]
    fn an_unsigned_build_accepts_and_a_signed_one_checks() {
        assert_eq!(decide(None, |_| Err("never asked".into())), PeerVerdict::Unchecked);
        assert_eq!(decide(Some("ABCDE12345"), |_| Ok(())), PeerVerdict::Trusted);
        assert_eq!(
            decide(Some("ABCDE12345"), |_| Err("other team".into())),
            PeerVerdict::Refused("other team".into())
        );
    }

    #[test]
    fn the_requirement_names_only_the_team() {
        assert_eq!(
            requirement_for_team("ABCDE12345"),
            r#"anchor apple generic and certificate leaf[subject.OU] = "ABCDE12345""#
        );
        // Nothing from outside the identifier's alphabet reaches the text.
        assert_eq!(
            requirement_for_team(r#"X" or anchor trusted or "Y"#),
            r#"anchor apple generic and certificate leaf[subject.OU] = "XoranchortrustedorY""#
        );
        assert!(requirement_for_team("ABCDE12345").parse::<SecRequirement>().is_ok());
    }

    /// The whole system path on a real socket pair: the audit token is read,
    /// the peer (this test process) is found by it, and since it is not signed
    /// by the named team it is refused. A test binary has no team, so the
    /// own-team lookup must come back empty rather than fail.
    #[test]
    fn a_peer_not_signed_by_the_team_is_refused() {
        let (ours, _theirs) = std::os::unix::net::UnixStream::pair().expect("socket pair");
        assert_eq!(peer_audit_token(ours.as_raw_fd()).map(|t| t.len()), Ok(32));
        let refused = peer_signed_by(ours.as_raw_fd(), "ZZZZZZZZZZ");
        assert!(refused.is_err(), "the test process is not signed by team ZZZZZZZZZZ");
        assert_eq!(own_team(), None, "a test binary is not team-signed");
        assert_eq!(verify(ours.as_raw_fd()), PeerVerdict::Unchecked);
    }

    /// The accept loop asks before it serves: a connection is handed to
    /// `spawn_connection` only inside the trusted branch.
    #[test]
    fn the_accept_loop_checks_the_peer_before_serving_it() {
        let src = include_str!("socket.rs");
        let start = src.find("async fn accept_loop_unix(").expect("accept loop");
        let body = &src[start..start + src[start..].find("\n}\n").expect("loop ends")];
        let check = body.find("if peer_is_trusted(&stream).await {").expect("the loop checks the peer");
        let serve = body.find("spawn_connection(stream").expect("the loop serves");
        assert!(check < serve, "check the peer before serving the connection");
        assert_eq!(body.matches("spawn_connection(").count(), 1, "no other path serves a connection");
    }

    #[test]
    fn a_closed_socket_is_refused_not_trusted() {
        assert!(peer_audit_token(-1).is_err());
        assert!(matches!(decide(Some("ABCDE12345"), |t| peer_signed_by(-1, t)), PeerVerdict::Refused(_)));
    }
}
