//! One key per repository, whatever spelling its remote has: `git@host:o/r.git`,
//! `ssh://git@host/o/r` and `https://host/o/r` are all `host/o/r`. A workspace
//! keeps the key of every remote of each of its repos, so the same repository
//! is known on any machine that cloned it, from a fork or from upstream.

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

/// The key of the repository a remote names: `host/path` when it is on a host
/// (see `hosted`), otherwise the remote itself, tidied (see `unhosted`).
pub fn from_remote(value: &str) -> String {
    let remote = value.trim().to_lowercase();
    hosted(&remote).unwrap_or_else(|| unhosted(&remote))
}

/// The name git would give a clone of `url`: its last part, without `.git`.
pub fn name_from_url(url: &str) -> Option<String> {
    let url = url.trim().trim_end_matches(['/', '\\']);
    let url = url.strip_suffix(".git").unwrap_or(url);
    let name = url.rsplit(['/', ':', '\\']).next()?.trim();
    (!matches!(name, "" | "." | "..")).then(|| name.to_string())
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
    addresses(path).into_iter().next().filter(|url| hosted(&url.trim().to_lowercase()).is_some())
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

/// The schemes that reach one repository of a host by the same path.
const HOSTING: [&str; 4] = ["https", "http", "ssh", "git"];

/// `host/path` for a lower case remote on a host, in either of the spellings
/// `git help urls` has: with a scheme, or ssh's short `user@host:path`. None
/// for a folder, another scheme, or a path that is not an owner and a name.
fn hosted(remote: &str) -> Option<String> {
    let (host, path) = if remote.trim_end_matches('/').contains("://") { with_scheme(remote)? } else { short_ssh(remote)? };
    let parts: Vec<String> = path.split('/').map(one_spelling).collect();
    let complete = parts.len() > 1 && parts.iter().all(|part| !part.is_empty());
    complete.then(|| format!("{host}/{}", parts.join("/")))
}

/// The host and path of `scheme://[user[:password]@]host[:port]/path`.
fn with_scheme(remote: &str) -> Option<(String, String)> {
    let url = url::Url::parse(remote).ok().filter(|url| HOSTING.contains(&url.scheme()))?;
    let host = url.host_str().filter(|host| !host.is_empty())?;
    // A server takes doubled slashes as one.
    let parts: Vec<&str> = without_git(url.path()).split('/').filter(|part| !part.is_empty()).collect();
    Some((host.to_string(), parts.join("/")))
}

/// The host and path of `[user@]host:path`. As git reads it, a slash before
/// the colon makes it a folder, and so does a single letter: a Windows drive.
fn short_ssh(remote: &str) -> Option<(String, String)> {
    if remote.contains(char::is_whitespace) {
        return None;
    }
    let (user, rest) = match remote.split_once('@') {
        // An `@` past the first colon is the path's.
        Some((user, rest)) if !user.contains(':') => (Some(user), rest),
        _ => (None, remote),
    };
    let named = |user: &str| !user.is_empty() && user.chars().all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c));
    if user.is_some_and(|user| !named(user)) {
        return None;
    }
    let (host, path) = match rest.strip_prefix('[') {
        Some(rest) => {
            let (address, path) = rest.split_once("]:")?;
            (format!("[{}]", address.parse::<std::net::Ipv6Addr>().ok()?), path)
        }
        None => {
            let (host, path) = rest.split_once(':')?;
            let drive = user.is_none() && host.len() == 1 && host.as_bytes()[0].is_ascii_alphabetic();
            if host.is_empty() || drive || host.contains(['/', '\\', '@', '[', ']']) {
                return None;
            }
            (host.to_string(), path)
        }
    };
    Some((host, without_git(path.strip_prefix('/').unwrap_or(path)).to_string()))
}

/// A lower case remote on no host `hosted` knows, without what may differ or
/// be secret in an address with a scheme: its credentials, query and fragment.
/// Only ssh's user stays: a path may be read from that user's home.
fn unhosted(remote: &str) -> String {
    let remote = without_git(remote);
    let scheme = remote.split_once("://").filter(|(scheme, _)| {
        scheme.starts_with(|c: char| c.is_ascii_lowercase())
            && scheme.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "+-.".contains(c))
    });
    let Some((scheme, rest)) = scheme else { return remote.to_string() };
    let rest = rest.split(['?', '#']).next().unwrap_or_default();
    let (server, path) = rest.split_at(rest.find('/').unwrap_or(rest.len()));
    // A password may have an `@` of its own; a user's name may not.
    let (user, host) = match server.split_once('@') {
        Some((user, _)) if user.contains(':') => (user.split(':').next(), server.rsplit('@').next().unwrap_or_default()),
        Some((user, host)) => (Some(user), host),
        None => (None, server),
    };
    let server = match user.filter(|user| scheme == "ssh" && !user.is_empty()) {
        Some(user) => format!("{user}@{host}"),
        None => host.to_string(),
    };
    let bare = format!("{scheme}://{server}{path}");
    without_git(bare.trim()).to_string()
}

/// `path` without its last slashes, then without `.git`.
fn without_git(path: &str) -> &str {
    let path = path.trim_end_matches('/');
    path.strip_suffix(".git").unwrap_or(path)
}

/// A part of a path with its escapes spelled one way: whatever a browser would
/// leave alone is itself, and any other byte is `%xx`, lower case. A part whose
/// escapes are broken, or are no text, stays as it came.
fn one_spelling(part: &str) -> String {
    let Some(text) = unescaped(part) else { return part.to_ascii_lowercase() };
    let mut out = String::with_capacity(part.len());
    for byte in text.to_lowercase().bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.~!*'()".contains(&byte) {
            out.push(char::from(byte));
        } else {
            out.push_str(&format!("%{byte:02x}"));
        }
    }
    out
}

fn unescaped(part: &str) -> Option<String> {
    let mut pieces = part.split('%');
    let mut bytes = pieces.next()?.as_bytes().to_vec();
    for piece in pieces {
        let digits = piece.get(..2).filter(|digits| digits.bytes().all(|digit| digit.is_ascii_hexdigit()))?;
        bytes.push(u8::from_str_radix(digits, 16).ok()?);
        bytes.extend_from_slice(&piece.as_bytes()[2..]);
    }
    String::from_utf8(bytes).ok()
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

    /// Keys are kept in the database: these are the ones it already has.
    #[test]
    fn a_kept_key_never_changes() {
        for (url, key) in [
            ("ssh://git@github.com/~acme/shop", "github.com/~acme/shop"),
            ("git@org-123.github.com:acme/shop", "org-123.github.com/acme/shop"),
            ("https://dev.azure.com/Org/My%20Project/_git/Repo", "dev.azure.com/org/my%20project/_git/repo"),
            ("git@host:a@b/c:d+e.git", "host/a%40b/c%3ad%2be"),
            ("https://host//a//./b.git///", "host/a/b"),
            ("https://host/a/b.git.git", "host/a/b.git"),
            ("https://host/a/b.git?x=1#y", "host/a/b"),
            ("https://host/a/%zz%41", "host/a/%zz%41"),
            ("https://h\u{f6}st.example/a/b", "xn--hst-sna.example/a/b"),
            ("https://host/shop.git", "https://host/shop"),
            ("https://user:secret@host/shop?x", "https://host/shop"),
            ("ssh://git:secret@host/shop.git", "ssh://git@host/shop"),
            ("foo://me:pw@Host/X.git/", "foo://host/x"),
            ("host:repo.git", "host:repo"),
            ("me@you@host:acme/shop", "me@you@host:acme/shop"),
            ("../shop.git", "../shop"),
            ("shop/a:b", "shop/a:b"),
            ("", ""),
        ] {
            assert_eq!(from_remote(url), key, "{url}");
        }
    }

    #[test]
    fn an_accent_beside_the_end_is_no_trouble() {
        assert_eq!(from_remote("git@host:\u{c9}/\u{e9}"), "host/%c3%a9/%c3%a9");
        assert_eq!(from_remote("https://host/a/%\u{e9}"), "host/a/%%c3%a9");
    }

    #[test]
    fn only_a_remote_on_a_host_is_hosted() {
        for url in ["https://host/a/b", "http://host/a/b", "ssh://host/a/b", "git://host/a/b", "host:a/b", "me@host:a/b"] {
            assert_eq!(hosted(url).as_deref(), Some("host/a/b"), "{url}");
        }
        for url in [
            "",
            "shop",
            "/srv/a/b",
            "./a:b/c",
            "c:/a/b",
            "file:///a/b",
            "ftp://host/a/b",
            "https://host",
            "https://host/a",
            "host:a",
            "a b:c/d",
        ] {
            assert_eq!(hosted(url), None, "{url}");
        }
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
