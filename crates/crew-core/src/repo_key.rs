//! One key per repository, whatever spelling its remote has: `git@host:o/r.git`,
//! `ssh://git@host/o/r` and `https://host/o/r` are all `host/o/r`. A workspace
//! keeps the key of every remote of each of its repos, so the same repository
//! is known on any machine that cloned it, from a fork or from upstream.
//!
//! Ported from another app's `packages/shared/src/git.ts` (`canonicalRepositoryPath`,
//! `parseGitRemoteRepository`, `normalizeGitRemoteUrl`).

use std::path::Path;
use std::time::Duration;

/// How long git may take to say what a folder is. It only reads the folder's
/// settings, and a workspace may be waiting on it with the database held.
const WITHIN: Duration = Duration::from_secs(5);

/// The key of a repository with no remote: only on this machine.
pub fn local(node: &str) -> String {
    format!("local:{node}:{}", uuid::Uuid::new_v4())
}

/// The key of a folder that is no repository.
pub fn folder(node: &str) -> String {
    format!("folder:{node}:{}", uuid::Uuid::new_v4())
}

/// `host/path` for a remote that names a host, otherwise the remote itself
/// lower case, without a password, query or fragment.
pub fn from_remote(value: &str) -> String {
    if let Some((host, path)) = parse(value) {
        return format!("{host}/{path}");
    }
    let remote = lower_case_remote(value);
    let re = regex::Regex::new(r"^([a-z][a-z0-9+.-]*)://(?:([^/?#:@]*)(?::[^/?#]*)?@)?([^?#]*)").expect("pattern");
    let Some(caps) = re.captures(&remote) else { return remote };
    let scheme = caps.get(1).map_or("", |m| m.as_str());
    let user = caps.get(2).map_or("", |m| m.as_str());
    let rest = caps.get(3).map_or("", |m| m.as_str());
    let login = if scheme == "ssh" && !user.is_empty() { format!("{user}@") } else { String::new() };
    lower_case_remote(&format!("{scheme}://{login}{rest}"))
}

/// The name a clone of `url` gets: its last path segment without `.git`.
pub fn name_from_url(url: &str) -> Option<String> {
    let trimmed = url.trim().trim_end_matches(['/', '\\']);
    let last = trimmed.rsplit(['/', '\\', ':']).next()?;
    let name = last.strip_suffix(".git").unwrap_or(last).trim();
    (!name.is_empty() && name != "." && name != "..").then(|| name.to_string())
}

/// The remotes a checkout has, as keys: `origin`'s first (or the first one's
/// when there is no `origin`), then the rest. Empty for a folder with no
/// remote, or that is no repository.
pub fn remotes(path: &Path) -> Vec<String> {
    let mut keys: Vec<String> = Vec::new();
    for url in addresses(path) {
        let key = from_remote(&url);
        if !keys.contains(&key) {
            keys.push(key);
        }
    }
    keys
}

/// Where a checkout can be cloned from again: the remote `remotes` names
/// first, as git has it, unless it is a folder of this machine's.
pub fn address(path: &Path) -> Option<String> {
    addresses(path).into_iter().next().filter(|url| parse(url).is_some())
}

/// The addresses of a checkout's remotes, `origin`'s first.
fn addresses(path: &Path) -> Vec<String> {
    let args = ["config", "--get-regexp", r"^remote\..*\.url$"];
    let Ok(text) = crate::worktree::run_within(&path.to_string_lossy(), &args, WITHIN) else { return Vec::new() };
    let mut named: Vec<(String, String)> = text
        .lines()
        .filter_map(|line| {
            let (key, url) = line.split_once(' ')?;
            let name = key.strip_prefix("remote.")?.strip_suffix(".url")?;
            Some((name.to_string(), url.to_string()))
        })
        .collect();
    if let Some(at) = named.iter().position(|(name, _)| name == "origin") {
        let origin = named.remove(at);
        named.insert(0, origin);
    }
    named.into_iter().map(|(_, url)| url).collect()
}

/// Whether `path` is a git checkout (its top level or inside one).
pub fn is_repo(path: &Path) -> bool {
    crate::worktree::run_within(&path.to_string_lossy(), &["rev-parse", "--is-inside-work-tree"], WITHIN)
        .is_ok_and(|said| said.trim() == "true")
}

fn strip_git_suffix(path: &str) -> &str {
    if path.len() >= 4 && path[path.len() - 4..].eq_ignore_ascii_case(".git") {
        &path[..path.len() - 4]
    } else {
        path
    }
}

fn lower_case_remote(value: &str) -> String {
    strip_git_suffix(value.trim().trim_end_matches('/')).to_lowercase()
}

/// The host and repository path a remote names, lower case and without a
/// port, or `None` for one that names no host, such as a local path.
fn parse(value: &str) -> Option<(String, String)> {
    let normalized = lower_case_remote(value);
    let scheme = regex::Regex::new(r"(?i)^(?:ssh|https?|git)://").expect("pattern");
    if scheme.is_match(&normalized) {
        let url = url::Url::parse(&value.trim().to_lowercase()).ok()?;
        let path = url.path().trim_end_matches('/');
        let segments: Vec<&str> = strip_git_suffix(path).split('/').filter(|s| !s.is_empty()).collect();
        if let Some(host) = url.host_str().filter(|h| !h.is_empty()) {
            if segments.len() > 1 {
                return Some((host.to_string(), canonical_path(&segments.join("/"))));
            }
        }
    }
    // A userless one-letter prefix is a Windows drive, not an SCP host.
    if regex::Regex::new(r"(?i)^[a-z]:").expect("pattern").is_match(&normalized) {
        return None;
    }
    let scp = regex::Regex::new(r"(?i)^(?:[a-zA-Z0-9._-]+@)?(\[[0-9a-f:.]+\]|[^@:/\\\s\[\]]+):/?([^/\s]+(?:/[^/\s]+)+)$")
        .expect("pattern");
    let caps = scp.captures(&normalized)?;
    let host = caps.get(1)?.as_str();
    let path = canonical_path(caps.get(2)?.as_str());
    if !host.starts_with('[') {
        return Some((host.to_string(), path));
    }
    // An IPv6 host spelled as the URL branch spells it, so `[::1]:a/b` and
    // `ssh://[::1]/a/b` share a key.
    let url = url::Url::parse(&format!("ssh://{host}")).ok()?;
    Some((url.host_str()?.to_string(), path))
}

/// A repository path in one lower-case spelling: remotes escape a name
/// differently (`a%20(b)`, `a%20%28b%29`, `a (b)`).
fn canonical_path(path: &str) -> String {
    path.split('/').map(canonical_segment).collect::<Vec<_>>().join("/")
}

fn canonical_segment(segment: &str) -> String {
    match decode(segment) {
        Some(decoded) => encode(&decoded.to_lowercase()).to_lowercase(),
        None => segment.to_lowercase(),
    }
}

/// `decodeURIComponent`: `None` for a malformed escape or bytes that are not UTF-8.
fn decode(segment: &str) -> Option<String> {
    let bytes = segment.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = segment.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// `encodeURIComponent`.
fn encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A git that never answers (here, settings read from a pipe nobody
    /// writes to) is given up on: the folder is taken as one with no remote.
    #[test]
    fn a_git_that_hangs_is_not_waited_on() {
        let dir = crate::test_dir::root().join(format!("crew-key-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let git = |args: &[&str]| {
            assert!(std::process::Command::new("git").arg("-C").arg(&dir).args(args).status().unwrap().success());
        };
        git(&["init", "-q"]);
        git(&["remote", "add", "origin", "https://github.com/acme/shop.git"]);
        assert_eq!(remotes(&dir), ["github.com/acme/shop"]);
        assert!(is_repo(&dir));
        let pipe = dir.join("settings");
        assert!(std::process::Command::new("mkfifo").arg(&pipe).status().unwrap().success());
        git(&["config", "include.path", &pipe.to_string_lossy()]);
        let started = std::time::Instant::now();
        assert!(remotes(&dir).is_empty());
        assert!(!is_repo(&dir));
        assert!(started.elapsed() < WITHIN * 4, "waited {:?}", started.elapsed());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn every_spelling_of_a_hosted_remote_is_one_key() {
        let key = "github.com/acme/shop";
        for url in [
            "git@github.com:acme/shop.git",
            "git@github.com:acme/shop",
            "github.com:acme/shop.git",
            "git@github.com:/acme/shop.git",
            "ssh://git@github.com/acme/shop.git",
            "ssh://git@github.com:22/acme/shop",
            "https://github.com/acme/shop.git",
            "https://github.com/acme/shop",
            "https://github.com/acme/shop/",
            "HTTPS://GitHub.com/Acme/Shop.GIT",
            "https://user:secret@github.com/acme/shop.git",
            "http://github.com:8080/acme/shop",
            "git://github.com/acme/shop.git",
            "  git@github.com:acme/shop.git  ",
        ] {
            assert_eq!(from_remote(url), key, "{url}");
        }
    }

    #[test]
    fn nested_groups_keep_their_whole_path() {
        assert_eq!(from_remote("git@gitlab.com:group/sub/repo.git"), "gitlab.com/group/sub/repo");
        assert_eq!(from_remote("https://gitlab.com/group/sub/repo"), "gitlab.com/group/sub/repo");
    }

    #[test]
    fn escapes_are_spelled_one_way() {
        let a = from_remote("https://host.example/team/a%20(b).git");
        assert_eq!(a, from_remote("https://host.example/team/a%20%28b%29"));
        assert_eq!(a, from_remote("https://host.example/team/a (b)"));
        assert_eq!(from_remote("https://host.example/team/%C3%84pfel"), from_remote("https://host.example/team/%c3%a4pfel"));
    }

    #[test]
    fn an_ipv6_host_is_one_key_both_ways() {
        assert_eq!(from_remote("[::1]:acme/shop.git"), from_remote("ssh://[::1]/acme/shop"));
    }

    #[test]
    fn a_remote_without_a_host_keeps_its_path() {
        assert_eq!(from_remote("file:///tmp/remotes/Shop.git"), "file:///tmp/remotes/shop");
        assert_eq!(from_remote("/srv/git/shop.git"), "/srv/git/shop");
        assert_eq!(from_remote("C:/repos/shop"), "c:/repos/shop", "a Windows drive is no SCP host");
    }

    #[test]
    fn a_key_never_keeps_a_password() {
        let key = from_remote("ftp://me:hunter2@host/x?y#z");
        assert!(!key.contains("hunter2") && !key.contains('?') && !key.contains('#'), "{key}");
    }

    #[test]
    fn a_clone_is_named_after_the_last_segment() {
        assert_eq!(name_from_url("git@github.com:acme/shop.git").as_deref(), Some("shop"));
        assert_eq!(name_from_url("https://github.com/acme/shop/").as_deref(), Some("shop"));
        assert_eq!(name_from_url("file:///tmp/remote/Site").as_deref(), Some("Site"));
        assert_eq!(name_from_url("host:repo").as_deref(), Some("repo"));
        assert_eq!(name_from_url("   "), None);
        assert_eq!(name_from_url("https://host/.."), None);
    }

    #[test]
    fn local_keys_are_their_own() {
        assert!(local("n1").starts_with("local:n1:"));
        assert_ne!(local("n1"), local("n1"));
        assert!(folder("n1").starts_with("folder:n1:"));
    }
}
