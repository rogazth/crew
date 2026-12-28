//! Which Chrome the agents' browser runs.

use std::path::{Path, PathBuf};

/// Names a binary to use instead of the installed Chrome.
pub const CHROME_PATH_ENV: &str = "CREW_CHROME_PATH";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    /// [`CHROME_PATH_ENV`].
    Named,
    /// The user's Google Chrome.
    Installed,
    // A pinned Chrome for Testing that Crew downloads into its data dir goes
    // here, tried after `Installed` (and before it on a managed machine).
}

#[derive(Clone, Debug)]
pub struct FoundChrome {
    pub path: PathBuf,
    pub source: Source,
    /// An organization's policies apply to it, and they can turn remote
    /// debugging off or force extensions in.
    pub managed: bool,
}

const MAC_APP: &str = "Google Chrome.app/Contents/MacOS/Google Chrome";
const MAC_POLICIES: &str = "/Library/Managed Preferences";
const LINUX_CHROMES: &[&str] = &[
    "/opt/google/chrome/chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/usr/lib/chromium/chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
];
const LINUX_POLICIES: &str = "/etc/opt/chrome/policies/managed";

/// The Chrome to launch, or `None` when this machine has none.
pub fn find_chrome() -> Option<FoundChrome> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let named = std::env::var_os(CHROME_PATH_ENV).map(PathBuf::from);
    resolve(named.as_deref(), home.as_deref(), &|path| path.is_file())
}

fn resolve(named: Option<&Path>, home: Option<&Path>, exists: &dyn Fn(&Path) -> bool) -> Option<FoundChrome> {
    if let Some(named) = named.filter(|path| !path.as_os_str().is_empty()) {
        if is_headless_shell(named) || !exists(named) {
            return None;
        }
        return Some(FoundChrome { path: named.to_path_buf(), source: Source::Named, managed: managed(home, exists) });
    }
    let path = installed(home, exists)?;
    Some(FoundChrome { path, source: Source::Installed, managed: managed(home, exists) })
}

fn installed(home: Option<&Path>, exists: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    let candidates: Vec<PathBuf> = if cfg!(target_os = "macos") {
        let mut list = vec![Path::new("/Applications").join(MAC_APP)];
        list.extend(home.map(|home| home.join("Applications").join(MAC_APP)));
        list
    } else if cfg!(target_os = "linux") {
        LINUX_CHROMES.iter().map(PathBuf::from).collect()
    } else {
        Vec::new()
    };
    candidates.into_iter().find(|path| exists(path) && !boxed(path))
}

/// A snap or a flatpak: its sandbox keeps the fds `--remote-debugging-pipe`
/// hands over and the `--user-data-dir` Crew picks out of reach. Ubuntu's
/// `/usr/bin/chromium-browser` is a script that runs the snap.
fn boxed(path: &Path) -> bool {
    let real = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    if real.starts_with("/snap") || real.starts_with("/var/lib/snapd") || real.to_string_lossy().contains("/flatpak/") {
        return true;
    }
    let Ok(mut file) = std::fs::File::open(&real) else { return false };
    let mut head = [0u8; 4096];
    let n = std::io::Read::read(&mut file, &mut head).unwrap_or(0);
    let head = &head[..n];
    let script = head.starts_with(b"#!");
    let text = String::from_utf8_lossy(head);
    script && (text.contains("/snap/") || text.contains("snap run") || text.contains("flatpak"))
}

/// Machine policies only; a user's own `chrome://policy` is not checked.
fn managed(home: Option<&Path>, exists: &dyn Fn(&Path) -> bool) -> bool {
    if cfg!(target_os = "macos") {
        let user = std::env::var("USER").ok().or_else(|| home.and_then(|home| home.file_name()?.to_str().map(String::from)));
        let base = Path::new(MAC_POLICIES);
        return exists(&base.join("com.google.Chrome.plist"))
            || user.is_some_and(|user| exists(&base.join(user).join("com.google.Chrome.plist")));
    }
    if cfg!(target_os = "linux") {
        return std::fs::read_dir(LINUX_POLICIES)
            .map(|dir| dir.flatten().any(|entry| entry.path().extension().is_some_and(|ext| ext == "json")))
            .unwrap_or(false);
    }
    false
}

/// chrome-headless-shell cannot pass for Chrome: its TLS handshake differs and
/// it has no `window.chrome`.
fn is_headless_shell(path: &Path) -> bool {
    path.to_string_lossy().to_ascii_lowercase().contains("chrome-headless-shell")
}

#[cfg(test)]
mod unit {
    use super::*;

    #[test]
    fn a_named_binary_wins_unless_it_is_the_headless_shell() {
        let all = |_: &Path| true;
        let named = resolve(Some(Path::new("/x/chrome")), None, &all).unwrap();
        assert_eq!(named.source, Source::Named);
        assert!(resolve(Some(Path::new("/x/chrome-headless-shell")), None, &all).is_none());
        assert!(resolve(Some(Path::new("/missing")), None, &|path| path != Path::new("/missing")).is_none());
    }

    #[test]
    fn a_snap_wrapper_is_not_a_chrome_crew_can_drive() {
        let dir = crate::test_dir::root().join(format!("crew-resolve-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let snap = dir.join("chromium-browser");
        std::fs::write(&snap, "#!/bin/sh\nexec /snap/bin/chromium \"$@\"\n").unwrap();
        let plain = dir.join("chromium");
        std::fs::write(&plain, "#!/bin/sh\nexec /usr/lib/chromium/chromium \"$@\"\n").unwrap();
        assert!(boxed(&snap));
        assert!(!boxed(&plain));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn falls_back_to_the_installed_chrome() {
        let found = resolve(None, Some(Path::new("/Users/someone")), &|path| !path.starts_with(MAC_POLICIES));
        if cfg!(any(target_os = "macos", target_os = "linux")) {
            assert_eq!(found.unwrap().source, Source::Installed);
        }
        assert!(resolve(None, None, &|_| false).is_none());
    }
}
