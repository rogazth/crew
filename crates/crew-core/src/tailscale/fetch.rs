//! What Tailscale publishes to install it, got from its own site and checked.
//! It is kept in memory until all of it is here: one that is cancelled or
//! breaks off leaves nothing.

use std::io::Write;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::time::Duration;

use super::Stop;
use crate::shell_path;

/// The one Tailscale recommends for a Mac: signed, from outside the App Store.
const PACKAGE: &str = "https://pkgs.tailscale.com/stable/Tailscale-latest-macos.pkg";
const SCRIPT: &str = "https://tailscale.com/install.sh";
/// Tailscale Inc., as Apple knows it: in the certificate of the package itself.
const TEAM: &str = "(W5364U7YZB)";

const MOST_PACKAGE: usize = 200 << 20;
const MOST_SCRIPT: usize = 256 << 10;
const STALLS: Duration = Duration::from_secs(30);

/// Where the package is, in that folder.
pub fn package_in(dir: &Path) -> PathBuf {
    dir.join("Tailscale.pkg")
}

pub struct Source {
    package: String,
    script: String,
    /// Tailscale's own site, over HTTPS and nowhere else. Only a test's is not.
    strict: bool,
}

impl Source {
    /// In a sandbox, whatever `CREW_TAILSCALE_FROM` serves, and never the real one.
    pub fn here() -> Self {
        if shell_path::sandbox_bin().is_none() {
            return Self { package: PACKAGE.into(), script: SCRIPT.into(), strict: true };
        }
        Self::at(&std::env::var("CREW_TAILSCALE_FROM").unwrap_or_else(|_| "http://127.0.0.1:1".into()))
    }

    pub fn at(base: &str) -> Self {
        Self { package: format!("{base}/Tailscale.pkg"), script: format!("{base}/install.sh"), strict: false }
    }

    /// Its `install.sh`, whole.
    pub fn script(&self, goes_on: impl Fn() -> bool) -> Result<Vec<u8>, Stop> {
        let script = self.get(&self.script, MOST_SCRIPT, goes_on, |_| true)?;
        if !is_the_script(&script) {
            return Err(Stop::Failed("What was downloaded isn’t Tailscale’s installer, so it wasn’t run".into()));
        }
        Ok(script)
    }

    /// Its package, in `dir`, which only this user may open.
    pub fn package(&self, dir: &Path, goes_on: impl Fn() -> bool, percent: impl Fn(u8) -> bool) -> Result<PathBuf, Stop> {
        let bytes = self.get(&self.package, MOST_PACKAGE, goes_on, percent)?;
        let _ = std::fs::remove_dir_all(dir);
        let path = package_in(dir);
        let put = || {
            std::fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)?;
            std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&path)?.write_all(&bytes)
        };
        put().map_err(|e: std::io::Error| {
            let _ = std::fs::remove_dir_all(dir);
            Stop::Failed(format!("Couldn’t save the download: {e}"))
        })?;
        Ok(path)
    }

    fn get(&self, url: &str, most: usize, goes_on: impl Fn() -> bool, percent: impl Fn(u8) -> bool) -> Result<Vec<u8>, Stop> {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().map_err(|e| e.to_string())?;
        runtime.block_on(async {
            let failed = |e: reqwest::Error| Stop::Failed(format!("Couldn’t download Tailscale: {}", why(&e)));
            let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(20)).read_timeout(STALLS);
            let client = if self.strict {
                client.https_only(true).redirect(reqwest::redirect::Policy::custom(|next| {
                    if next.previous().len() < 5 && is_theirs(next.url()) {
                        next.follow()
                    } else {
                        next.error("it left Tailscale’s site")
                    }
                }))
            } else {
                client
            };
            let mut response = client.build().map_err(failed)?.get(url).send().await.map_err(failed)?;
            if !response.status().is_success() {
                return Err(Stop::Failed(format!(
                    "Couldn’t download Tailscale: its site answered {}",
                    response.status().as_u16()
                )));
            }
            let whole = response.content_length();
            let (mut bytes, mut said) = (Vec::new(), None);
            while let Some(chunk) = response.chunk().await.map_err(failed)? {
                if !goes_on() {
                    return Err(Stop::Left);
                }
                if bytes.len() + chunk.len() > most {
                    return Err(Stop::Failed("What was downloaded is too large to be Tailscale".into()));
                }
                bytes.extend_from_slice(&chunk);
                let now = whole.filter(|whole| *whole > 0).map(|whole| (bytes.len() as u64 * 100 / whole).min(100) as u8);
                if let Some(now) = now.filter(|_| now != said) {
                    said = Some(now);
                    if !percent(now) {
                        return Err(Stop::Left);
                    }
                }
            }
            if goes_on() {
                Ok(bytes)
            } else {
                Err(Stop::Left)
            }
        })
    }
}

/// The last cause, which is the one that says something.
fn why(error: &reqwest::Error) -> String {
    let mut cause: &dyn std::error::Error = error;
    while let Some(next) = cause.source() {
        cause = next;
    }
    cause.to_string()
}

fn is_theirs(url: &reqwest::Url) -> bool {
    url.scheme() == "https" && url.host_str().is_some_and(|host| host == "tailscale.com" || host.ends_with(".tailscale.com"))
}

/// Whether it is all there and says it is theirs: all it does is in a function that its last line calls, and a page of some
/// other network's sign-in is not that.
fn is_the_script(bytes: &[u8]) -> bool {
    std::str::from_utf8(bytes).is_ok_and(|text| {
        text.starts_with("#!/bin/sh\n") && text.contains("Copyright (c) Tailscale Inc") && text.trim_end().ends_with("}\n\nmain")
    })
}

/// Whether what `pkgutil --check-signature` said is that Apple vouches for who signed it, and that it was Tailscale.
pub fn is_tailscales(said: &str) -> bool {
    let mut lines = said.lines().map(str::trim);
    let vouched = lines.any(|line| line.starts_with("Status: signed by a developer certificate issued by Apple"));
    // Its chain goes after its status, and the first of it is who signed.
    vouched
        && lines
            .find_map(|line| line.strip_prefix("1. "))
            .is_some_and(|signer| signer.starts_with("Developer ID Installer: ") && signer.ends_with(TEAM))
}

#[cfg(test)]
mod unit {
    use super::*;

    const GOOD: &str = "Package \"Tailscale.pkg\":\n   Status: signed by a developer certificate issued by Apple for distribution\n   Notarization: trusted by the Apple notary service\n   Signed with a trusted timestamp on: 2026-12-01 10:00:00 +0000\n   Certificate Chain:\n    1. Developer ID Installer: Tailscale Inc. (W5364U7YZB)\n       Expires: 2028-12-12 10:00:00 +0000\n       ------------------------------------------------------------------------\n    2. Developer ID Certification Authority\n    3. Apple Root CA\n";

    #[test]
    fn only_a_package_apple_says_tailscale_signed_is_theirs() {
        assert!(is_tailscales(GOOD));
        for (from, to) in [
            ("signed by a developer certificate issued by Apple for distribution", "signed by untrusted certificate"),
            ("signed by a developer certificate issued by Apple for distribution", "no signature"),
            (
                "signed by a developer certificate issued by Apple for distribution",
                "signed by a certificate that has since expired",
            ),
            ("W5364U7YZB", "ABCDE12345"),
            (
                "Developer ID Installer: Tailscale Inc. (W5364U7YZB)",
                "Developer ID Installer: Tailscale (W5364U7YZB) Ltd. (ABCDE12345)",
            ),
            ("Developer ID Installer", "Apple Development"),
        ] {
            assert!(!is_tailscales(&GOOD.replace(from, to)), "{to}");
        }
        assert!(!is_tailscales(""));
    }

    #[test]
    fn only_a_whole_script_of_theirs_is_run() {
        let whole = "#!/bin/sh\n# Copyright (c) Tailscale Inc & contributors\nmain() {\n\techo hi\n}\n\nmain\n";
        assert!(is_the_script(whole.as_bytes()));
        assert!(!is_the_script(&whole.as_bytes()[..whole.len() - 5]));
        assert!(!is_the_script(b"<!doctype html><title>Sign in to this network</title>"));
        assert!(!is_the_script(b""));
    }

    #[test]
    fn it_never_leaves_their_site_nor_https() {
        let theirs = |url: &str| is_theirs(&url.parse().unwrap());
        assert!(theirs("https://pkgs.tailscale.com/stable/a.pkg") && theirs("https://tailscale.com/install.sh"));
        assert!(!theirs("http://tailscale.com/install.sh"));
        assert!(!theirs("https://tailscale.com.example.com/a") && !theirs("https://eviltailscale.com/a"));
    }

    #[test]
    fn outside_a_sandbox_it_is_the_real_one() {
        assert!([PACKAGE, SCRIPT].iter().all(|url| is_theirs(&url.parse().unwrap())));
    }
}
