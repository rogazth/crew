//! GitHub through the person's own GitHub CLI (`gh`): whether it is signed
//! in, the repositories of their account and organizations, a search across
//! GitHub, and the credential a clone of github.com uses.
//!
//! Crew never sees the token: listing runs `gh`, and a clone asks
//! `gh auth git-credential` through git's credential helper, never an address
//! or an argument with the token in it.

use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use crew_protocol::{GithubOwnerFailed, GithubRepo, GithubRepos, GithubStatus};
use serde::Deserialize;

use crate::provider_status::run_checked_in;

const STATUS_FOR: Duration = Duration::from_secs(60);
const REPOS_FOR: Duration = Duration::from_secs(10 * 60);
/// The most a list of one owner's repositories holds; an owner with that
/// many may have more.
const LIST_LIMIT: usize = 1000;
/// The most `gh` processes a listing or a search runs at once.
const AT_ONCE: usize = 8;

/// The `gh` on the shell PATH, by its full path: never one a relative
/// entry of the PATH finds, which would change with the folder it runs in.
pub fn gh() -> Option<PathBuf> {
    crate::shell_path::resolve("gh").filter(|path| path.is_absolute())
}

/// Whether `gh` can list the person's repositories, what was found in the
/// last minute unless `refresh`.
pub fn status(refresh: bool) -> GithubStatus {
    static LAST: OnceLock<Mutex<Option<(Instant, Option<PathBuf>, GithubStatus)>>> = OnceLock::new();
    let last = LAST.get_or_init(|| Mutex::new(None));
    let path = gh();
    if !refresh {
        if let Some((at, was, status)) = last.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
            if at.elapsed() < STATUS_FOR && *was == path {
                return status.clone();
            }
        }
    }
    let status = status_of(path.as_deref());
    *last.lock().unwrap_or_else(|e| e.into_inner()) = Some((Instant::now(), path, status.clone()));
    status
}

/// The `gh` a clone of github.com asks for the credential: the one on the
/// PATH, when it is signed in.
pub fn ready() -> Option<PathBuf> {
    (status(false).state == "ready").then(gh).flatten()
}

fn state(state: &str, login: Option<String>) -> GithubStatus {
    GithubStatus { state: state.into(), login }
}

/// `status` of the `gh` at `path`.
pub fn status_of(path: Option<&Path>) -> GithubStatus {
    status_within(path, Duration::from_secs(5))
}

/// `status_of`, waiting `wait` for `gh` to answer: one that doesn't (it
/// checks each account with GitHub) is `unreachable`, as is one that says
/// it timed out; neither means it isn't installed or signed in.
fn status_within(path: Option<&Path>, wait: Duration) -> GithubStatus {
    let Some(path) = path.filter(|path| runnable(path)) else { return state("missing", None) };
    match run_checked_in(path, &["auth", "status", "--hostname", "github.com"], None, wait) {
        None => state("unreachable", None),
        Some((_, text)) => match signed_in(&text) {
            Some(login) => state("ready", login),
            None if text.contains("Timeout trying") => state("unreachable", None),
            None => state("signed-out", None),
        },
    }
}

/// Whether `path` is a file that can run.
fn runnable(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
}

/// From what `gh auth status` says: the active account it is signed in as,
/// `Some(None)` when signed in without a name it could read, `None` when
/// not signed in, or when the active account is one it couldn't check
/// (`X Failed to log in to …`, `X Timeout trying to log in to …`): that is
/// the one a clone would ask.
fn signed_in(text: &str) -> Option<Option<String>> {
    static LOGGED: OnceLock<regex::Regex> = OnceLock::new();
    static ACCOUNT: OnceLock<regex::Regex> = OnceLock::new();
    let logged = LOGGED.get_or_init(|| regex::Regex::new(r"Logged in to \S+ (?:account|as) (\S+)").expect("pattern"));
    let account = ACCOUNT.get_or_init(|| regex::Regex::new(r"\bto \S+ (?:account|as) \S+").expect("pattern"));
    let mut signed = false;
    let mut first = None;
    // The account line read last: `Some(None)` for one not signed in.
    let mut current: Option<Option<String>> = None;
    for line in text.lines() {
        if let Some(found) = logged.captures(line) {
            signed = true;
            let name = found[1].trim_end_matches(['(', ')']).to_string();
            first = first.or_else(|| Some(name.clone()));
            current = Some(Some(name));
        } else if account.is_match(line) {
            current = Some(None);
        } else if line.contains("Active account: true") {
            match current {
                Some(Some(name)) => return Some(Some(name)),
                Some(None) => return None,
                None => {}
            }
        }
    }
    signed.then_some(first)
}

/// The person's repositories and their organizations', what was found in
/// the last minutes unless `refresh`.
pub fn repos(refresh: bool) -> GithubRepos {
    static LAST: OnceLock<Mutex<Option<(Instant, GithubRepos)>>> = OnceLock::new();
    let last = LAST.get_or_init(|| Mutex::new(None));
    let status = status(refresh);
    if !refresh {
        if let Some((at, found)) = last.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
            if at.elapsed() < REPOS_FOR && found.status == status {
                return found.clone();
            }
        }
    }
    let found = match (status.state.as_str(), gh()) {
        ("ready", Some(path)) => {
            let (repos, failed, truncated) = list(&path, status.login.as_deref());
            GithubRepos { status, repos, failed, truncated }
        }
        _ => GithubRepos { status, repos: Vec::new(), failed: Vec::new(), truncated: Vec::new() },
    };
    *truncated().lock().unwrap_or_else(|e| e.into_inner()) = found.truncated.clone();
    *last.lock().unwrap_or_else(|e| e.into_inner()) = Some((Instant::now(), found.clone()));
    found
}

/// The owners the last `repos` couldn't list whole: a search asks GitHub
/// for each of them by name.
fn truncated() -> &'static Mutex<Vec<String>> {
    static TRUNCATED: OnceLock<Mutex<Vec<String>>> = OnceLock::new();
    TRUNCATED.get_or_init(Default::default)
}

/// `run` over each of `items`, at most `AT_ONCE` at a time, in their order;
/// `None` for one whose run panicked.
fn at_most<T: Sync, R: Send>(items: &[T], run: impl Fn(&T) -> R + Sync) -> Vec<Option<R>> {
    let next = AtomicUsize::new(0);
    let done: Mutex<Vec<Option<R>>> = Mutex::new((0..items.len()).map(|_| None).collect());
    std::thread::scope(|scope| {
        for _ in 0..AT_ONCE.min(items.len()) {
            scope.spawn(|| loop {
                let at = next.fetch_add(1, Ordering::Relaxed);
                let Some(item) = items.get(at) else { break };
                let out = crate::fault::contain(|| run(item)).ok();
                done.lock().unwrap_or_else(|e| e.into_inner())[at] = out;
            });
        }
    });
    done.into_inner().unwrap_or_else(|e| e.into_inner())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Listed {
    #[serde(alias = "fullName")]
    name_with_owner: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    is_private: bool,
    #[serde(default)]
    pushed_at: Option<String>,
    url: String,
}

impl From<Listed> for GithubRepo {
    fn from(one: Listed) -> Self {
        GithubRepo {
            full_name: one.name_with_owner,
            description: one.description.filter(|text| !text.trim().is_empty()),
            private: one.is_private,
            pushed_at: one.pushed_at.filter(|at| !at.starts_with("0001")),
            url: one.url,
        }
    }
}

/// What `gh` said when it failed, in one short line.
fn reason(text: &str) -> String {
    let line = text.lines().map(str::trim).find(|line| !line.is_empty()).unwrap_or("GitHub CLI didn’t answer");
    let line = line.strip_prefix("GraphQL: ").unwrap_or(line);
    let mut out: String = line.chars().take(240).collect();
    if out.len() < line.len() {
        out.push('…');
    }
    out
}

/// The repositories of `login` and of every organization `gh` sees, the
/// most recently pushed first. An owner whose list fails (an organization
/// that wants single sign-on, one without access) is left out and said in
/// the second list; the others still come. The third: the owners whose list
/// came full (`LIST_LIMIT`), which may have more.
pub fn list(gh: &Path, login: Option<&str>) -> (Vec<GithubRepo>, Vec<GithubOwnerFailed>, Vec<String>) {
    let mut failed = Vec::new();
    let mut owners: Vec<String> = login.map(str::to_string).into_iter().collect();
    match run_checked_in(gh, &["api", "--paginate", "user/orgs", "--jq", ".[].login"], None, Duration::from_secs(20)) {
        Some((true, text)) => owners.extend(text.lines().map(str::trim).filter(|line| !line.is_empty()).map(str::to_string)),
        Some((false, text)) => failed.push(GithubOwnerFailed { owner: String::new(), error: reason(&text) }),
        None => failed.push(GithubOwnerFailed { owner: String::new(), error: "GitHub CLI took too long to answer".into() }),
    }
    owners.dedup();
    let limit = LIST_LIMIT.to_string();
    let lists = at_most(&owners, |owner| {
        let args = [
            "repo",
            "list",
            owner.as_str(),
            "--limit",
            limit.as_str(),
            "--json",
            "nameWithOwner,description,isPrivate,pushedAt,url",
        ];
        match run_checked_in(gh, &args, None, Duration::from_secs(60)) {
            Some((true, text)) => serde_json::from_str::<Vec<Listed>>(&text)
                .map(|listed| listed.into_iter().map(GithubRepo::from).collect::<Vec<_>>())
                .map_err(|_| "GitHub CLI answered something Crew couldn’t read".to_string()),
            Some((false, text)) => Err(reason(&text)),
            None => Err("GitHub CLI took too long to answer".into()),
        }
    });
    let mut repos: Vec<GithubRepo> = Vec::new();
    let mut truncated = Vec::new();
    for (owner, listed) in owners.into_iter().zip(lists) {
        match listed.unwrap_or_else(|| Err("GitHub CLI stopped".into())) {
            Ok(listed) => {
                if listed.len() >= LIST_LIMIT {
                    truncated.push(owner);
                }
                repos.extend(listed);
            }
            Err(error) => failed.push(GithubOwnerFailed { owner, error }),
        }
    }
    repos.sort_by(|a, b| b.pushed_at.cmp(&a.pushed_at).then_with(|| a.full_name.cmp(&b.full_name)));
    repos.dedup_by(|a, b| a.full_name.eq_ignore_ascii_case(&b.full_name));
    (repos, failed, truncated)
}

/// Repositories across GitHub that match `query`, the best match first.
pub fn search(query: &str) -> Result<Vec<GithubRepo>, String> {
    static MEMO: OnceLock<Memo> = OnceLock::new();
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let path = ready().ok_or("GitHub CLI isn’t signed in")?;
    let owners = truncated().lock().unwrap_or_else(|e| e.into_inner()).clone();
    search_with(&path, query, &owners, MEMO.get_or_init(Memo::default))
}

/// How many repositories one search answers with.
const SEARCH_LIMIT: usize = 20;

/// How long a search's answer is used again instead of asking GitHub, which
/// takes 30 searches a minute.
const SEARCH_FOR: Duration = Duration::from_secs(2 * 60);

/// What `search_one` was answered lately, by owner (none for all of GitHub)
/// and words in lowercase.
#[derive(Default)]
pub struct Memo(Mutex<Vec<(Option<String>, String, Instant, Vec<GithubRepo>)>>);

impl Memo {
    /// The answer for `words` in `owner`'s repositories: the same words asked
    /// lately, or, in an owner's, what fewer words found that still matches
    /// (a query typed on keeps narrowing what that owner had).
    fn recall(&self, owner: Option<&str>, words: &str) -> Option<Vec<GithubRepo>> {
        let words = words.to_lowercase();
        let mut kept = self.0.lock().unwrap_or_else(|e| e.into_inner());
        kept.retain(|(_, _, at, _)| at.elapsed() < SEARCH_FOR);
        let owner = owner.map(str::to_lowercase);
        let same = kept.iter().filter(|(of, ..)| *of == owner);
        if let Some((.., found)) = same.clone().find(|(_, asked, ..)| *asked == words) {
            return Some(found.clone());
        }
        owner.as_ref()?;
        // A full page may have left out what the longer words find.
        let fewer = same
            .filter(|(_, asked, _, found)| words.starts_with(asked.as_str()) && !found.is_empty() && found.len() < SEARCH_LIMIT);
        let (.., found) = fewer.max_by_key(|(_, asked, ..)| asked.len())?;
        let narrowed: Vec<GithubRepo> = found.iter().filter(|repo| matches_words(repo, &words)).cloned().collect();
        (!narrowed.is_empty()).then_some(narrowed)
    }

    fn keep(&self, owner: Option<&str>, words: &str, found: &[GithubRepo]) {
        let mut kept = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if kept.len() >= 200 {
            kept.remove(0);
        }
        kept.push((owner.map(str::to_lowercase), words.to_lowercase(), Instant::now(), found.to_vec()));
    }
}

/// Whether each of `words` (lowercase) is in `repo`'s name or description.
fn matches_words(repo: &GithubRepo, words: &str) -> bool {
    let text = format!("{} {}", repo.full_name, repo.description.as_deref().unwrap_or("")).to_lowercase();
    words.split_whitespace().all(|word| text.contains(word))
}

/// `search` with the `gh` at `gh`. A query without an owner also searches
/// each of `owners` (those whose list came full) by name, and their
/// matches come first: GitHub's search across everyone may rank them past
/// what it answers.
pub fn search_with(gh: &Path, query: &str, owners: &[String], memo: &Memo) -> Result<Vec<GithubRepo>, String> {
    // An `owner/name` searches that owner's repositories for the name.
    let (owner, words) = match query.split_once('/') {
        Some((owner, name)) if !owner.is_empty() && !owner.contains(char::is_whitespace) => (Some(owner), name),
        _ => (None, query),
    };
    let asks: Vec<Option<&str>> = match owner {
        Some(owner) => vec![Some(owner)],
        None => owners.iter().map(|owner| Some(owner.as_str())).chain([None]).collect(),
    };
    let answers = at_most(&asks, |owner| match memo.recall(*owner, words) {
        Some(found) => Ok(found),
        None => search_one(gh, *owner, words).inspect(|found| memo.keep(*owner, words, found)),
    });
    let mut found: Vec<GithubRepo> = Vec::new();
    let mut error = None;
    for answer in answers {
        match answer.unwrap_or_else(|| Err("GitHub CLI stopped".into())) {
            Ok(repos) => {
                for repo in repos {
                    if !found.iter().any(|seen| seen.full_name.eq_ignore_ascii_case(&repo.full_name)) {
                        found.push(repo);
                    }
                }
            }
            Err(why) => error = error.or(Some(why)),
        }
    }
    match error {
        Some(why) if found.is_empty() => Err(why),
        _ => Ok(found),
    }
}

/// One `gh search repos` for `words`, in `owner`'s repositories if any. The
/// words come after `--`, so none is taken for an option.
fn search_one(gh: &Path, owner: Option<&str>, words: &str) -> Result<Vec<GithubRepo>, String> {
    let owner = owner.map(|owner| format!("--owner={owner}"));
    let limit = SEARCH_LIMIT.to_string();
    let mut args = vec!["search", "repos", "--limit", limit.as_str(), "--json", "fullName,description,isPrivate,pushedAt,url"];
    args.extend(owner.as_deref());
    args.push("--");
    args.extend(words.split_whitespace());
    match run_checked_in(gh, &args, None, Duration::from_secs(20)) {
        Some((true, text)) => serde_json::from_str::<Vec<Listed>>(&text)
            .map(|listed| listed.into_iter().map(GithubRepo::from).collect())
            .map_err(|_| "GitHub CLI answered something Crew couldn’t read".to_string()),
        Some((false, text)) => Err(reason(&text)),
        None => Err("GitHub CLI took too long to answer".into()),
    }
}

/// Whether `url` is a plain https address on github.com, one `gh` has the
/// credential for.
pub fn is_github_https(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    lower.strip_prefix("https://github.com/").is_some_and(|rest| !rest.is_empty())
}

/// `path` quoted for the shell git runs a `!` helper with.
fn quoted(path: &Path) -> String {
    format!("'{}'", path.to_string_lossy().replace('\'', "'\\''"))
}

/// The `-c` options a `git clone` from github.com takes to ask `gh` for the
/// credential: no other helper first (none of them keeps it, the keychain
/// neither), then `gh`'s.
pub fn clone_config(gh: &Path) -> [String; 4] {
    ["-c".into(), "credential.helper=".into(), "-c".into(), format!("credential.helper=!{} auth git-credential", quoted(gh))]
}

/// The key of the helpers a clone keeps for github.com.
const HELPER_KEY: &str = "credential.https://github.com.helper";

/// What `kept_helper` says when there is no `gh` to ask.
pub const GH_GONE: &str = "Crew can’t find GitHub CLI anymore. Reinstall it, then try again.";
/// What `kept_helper` says when `gh` gave no credential.
pub const GH_SIGNED_OUT: &str = "Crew can’t sign in to GitHub. Sign in to GitHub CLI again, then try again.";

/// The name of the file `kept_helper` runs, in the data dir's `bin/`.
const HELPER_FILE: &str = "crew-gh-helper";

/// What `HELPER_FILE` holds: it asks the `gh` at its first argument, or the
/// one on the PATH if that one moved (a new install); only a `gh` at an
/// absolute path. With none, or none signed in, git hears why and stops
/// there (`quit=1`) instead of asking in Terminal for a password GitHub
/// doesn't take.
fn helper_script() -> String {
    format!(
        "#!/bin/sh
# Crew's GitHub CLI helper for the repositories it copied from github.com.
g=$1; shift
case \"$g\" in /*) [ -x \"$g\" ] || g= ;; *) g= ;; esac
[ -n \"$g\" ] || g=$(command -v gh 2>/dev/null) || g=
case \"$g\" in /*) ;; *) g= ;; esac
if [ \"$1\" != get ]; then [ -z \"$g\" ] || \"$g\" auth git-credential \"$@\"; exit 0; fi
if [ -n \"$g\" ] && out=$(\"$g\" auth git-credential get); then
  case \"$out\" in *password=*) printf '%s\\n' \"$out\"; exit 0 ;; esac
fi
if [ -n \"$g\" ]; then echo '{GH_SIGNED_OUT}' >&2; else echo '{GH_GONE}' >&2; fi
echo quit=1
"
    )
}

/// Where `HELPER_FILE` goes: the environment's data dir, so a test's own.
pub fn helper_file() -> PathBuf {
    crate::paths::layout().data.join("bin").join(HELPER_FILE)
}

/// Writes `HELPER_FILE` if it is missing or holds another version, through
/// a file of its own renamed over it so git never runs half of one.
pub fn write_helper_file() -> Result<PathBuf, String> {
    let file = helper_file();
    let script = helper_script();
    // Runnable, and writable by its owner alone: one anyone can change would
    // hand them the GitHub token.
    let kept_as = |path: &Path| std::fs::metadata(path).is_ok_and(|meta| meta.permissions().mode() & 0o7777 == 0o755);
    if std::fs::read_to_string(&file).is_ok_and(|kept| kept == script) && kept_as(&file) {
        return Ok(file);
    }
    let dir = file.parent().ok_or("no folder for the GitHub CLI helper")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let next = dir.join(format!(".{HELPER_FILE}.{}.{:?}", std::process::id(), std::thread::current().id()));
    std::fs::write(&next, &script).map_err(|e| format!("{}: {e}", next.display()))?;
    std::fs::set_permissions(&next, std::fs::Permissions::from_mode(0o755)).map_err(|e| format!("{}: {e}", next.display()))?;
    std::fs::rename(&next, &file).map_err(|e| format!("{}: {e}", file.display()))?;
    Ok(file)
}

/// The helper a clone keeps in its own config so that `fetch` and `push` to
/// github.com ask the same `gh` (see `helper_script`): `HELPER_FILE` at its
/// absolute path, with `gh`'s, so a git that fails says that, and not a
/// script.
pub fn kept_helper(gh: &Path) -> String {
    format!("!{} {}", quoted(&helper_file()), quoted(gh))
}

/// Whether `helper` is one Crew wrote: `kept_helper`, or the shell function
/// it was before it went into a file.
fn crews(helper: &str) -> bool {
    (helper.starts_with("!f() {") && helper.contains("auth git-credential"))
        || (helper.starts_with('!') && helper.contains(&format!("/{HELPER_FILE}'")))
}

/// Writes `kept_helper` into the clone at `dest`, after an empty helper
/// that sets aside the others for github.com.
pub fn keep_helper(dest: &Path, gh: &Path) -> Result<(), String> {
    write_helper_file()?;
    let _ = git_in(dest, &["config", "--local", "--unset-all", HELPER_KEY]);
    git_in(dest, &["config", "--local", HELPER_KEY, ""])?;
    git_in(dest, &["config", "--local", "--add", HELPER_KEY, &kept_helper(gh)]).map(drop)
}

/// Writes `kept_helper` for `gh` again into the clone at `dest` if it
/// keeps one for another path (GitHub CLI moved, or was installed again
/// somewhere else) or an older form of it. A clone that keeps none of
/// Crew's is left as it is.
/// Whether it was written.
pub fn renew_helper(dest: &Path, gh: &Path) -> Result<bool, String> {
    let Ok(kept) = git_in(dest, &["config", "--local", "--get-all", HELPER_KEY]) else { return Ok(false) };
    let kept: Vec<&str> = kept.lines().collect();
    let now = kept_helper(gh);
    if !kept.iter().any(|one| crews(one)) || kept == ["", now.as_str()] {
        return Ok(false);
    }
    keep_helper(dest, gh).map(|()| true)
}

/// `git -C dest args`, what it printed when it worked.
fn git_in(dest: &Path, args: &[&str]) -> Result<String, String> {
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(dest)
        .args(args)
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|e| format!("git: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn temp(tag: &str) -> PathBuf {
        let dir = crate::test_dir::root().join(format!("crew-gh-{tag}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        std::fs::canonicalize(dir).expect("real")
    }

    /// A `gh` that answers from a shell `case` on its arguments.
    fn fake_gh(dir: &Path, body: &str) -> PathBuf {
        let path = dir.join("gh");
        std::fs::write(&path, format!("#!/bin/sh\ncase \"$*\" in\n{body}\nesac\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    #[test]
    fn reads_the_active_account() {
        let one = "github.com\n  ✓ Logged in to github.com account rogazth (keyring)\n  - Active account: true\n";
        assert_eq!(signed_in(one), Some(Some("rogazth".into())));
        let two = "github.com\n  ✓ Logged in to github.com account first (keyring)\n  - Active account: false\n  ✓ Logged in to github.com account second (GH_TOKEN)\n  - Active account: true\n";
        assert_eq!(signed_in(two), Some(Some("second".into())));
        assert_eq!(signed_in("github.com\n  ✓ Logged in to github.com as old (oauth_token)\n"), Some(Some("old".into())));
        assert_eq!(signed_in("You are not logged into any GitHub hosts. To log in, run: gh auth login\n"), None);
    }

    #[test]
    fn an_active_account_that_failed_is_not_signed_in() {
        let failed_active = "github.com\n  ✓ Logged in to github.com account first (keyring)\n  - Active account: false\n  X Failed to log in to github.com account second (keyring)\n  - Active account: true\n  - The token in keyring is invalid.\n";
        assert_eq!(signed_in(failed_active), None, "never the account before it");
        let timed_out =
            "github.com\n  X Timeout trying to log in to github.com account ana (keyring)\n  - Active account: true\n";
        assert_eq!(signed_in(timed_out), None);
        let failed_other = "github.com\n  X Failed to log in to github.com account old (keyring)\n  - Active account: false\n  ✓ Logged in to github.com account ana (keyring)\n  - Active account: true\n";
        assert_eq!(signed_in(failed_other), Some(Some("ana".into())));
    }

    #[test]
    fn says_missing_signed_out_or_ready() {
        assert_eq!(status_of(None), state("missing", None));
        assert_eq!(status_of(Some(Path::new("/nonexistent/gh"))), state("missing", None));
        let dir = temp("status");
        let out =
            fake_gh(&dir, "'auth status --hostname github.com') echo 'You are not logged into any GitHub hosts.' >&2; exit 1 ;;");
        assert_eq!(status_of(Some(&out)), state("signed-out", None));
        let ready = fake_gh(
            &dir,
            "'auth status --hostname github.com') echo 'github.com'; echo '  ✓ Logged in to github.com account ana (keyring)'; echo '  - Active account: true' ;;",
        );
        assert_eq!(status_of(Some(&ready)), state("ready", Some("ana".into())));
    }

    #[test]
    fn a_gh_that_cant_reach_github_is_unreachable_not_signed_out() {
        let dir = temp("unreachable");
        let timed_out = fake_gh(
            &dir,
            "'auth status --hostname github.com') echo 'github.com'; echo '  X Timeout trying to log in to github.com account ana (keyring)'; echo '  - Active account: true'; exit 1 ;;",
        );
        assert_eq!(status_of(Some(&timed_out)), state("unreachable", None));
        let slow = fake_gh(&dir, "'auth status --hostname github.com') sleep 5 ;;");
        assert_eq!(status_within(Some(&slow), Duration::from_millis(300)), state("unreachable", None));
        let not_runnable = dir.join("not-runnable");
        std::fs::write(&not_runnable, "").unwrap();
        assert_eq!(status_of(Some(&not_runnable)), state("missing", None));
        assert_eq!(status_of(Some(&dir)), state("missing", None), "a folder is no gh");
    }

    #[test]
    fn lists_every_owner_and_keeps_going_past_one_that_fails() {
        let dir = temp("list");
        let gh = fake_gh(
            &dir,
            r#"'api --paginate user/orgs --jq .[].login') printf 'acme\nsso-corp\n' ;;
'repo list ana '*) echo '[{"nameWithOwner":"ana/notes","description":"","isPrivate":true,"pushedAt":"2026-11-01T10:00:00Z","url":"https://github.com/ana/notes"}]' ;;
'repo list acme '*) echo '[{"nameWithOwner":"acme/shop","description":"The store","isPrivate":false,"pushedAt":"2026-12-01T10:00:00Z","url":"https://github.com/acme/shop"}]' ;;
'repo list sso-corp '*) echo 'GraphQL: Resource protected by organization SAML enforcement. You must grant your OAuth token access to this organization. (organization)' >&2; exit 1 ;;"#,
        );
        let (repos, failed, truncated) = list(&gh, Some("ana"));
        assert!(truncated.is_empty());
        let names: Vec<_> = repos.iter().map(|one| one.full_name.as_str()).collect();
        assert_eq!(names, ["acme/shop", "ana/notes"]);
        assert_eq!(repos[1].description, None);
        assert!(repos[1].private);
        assert_eq!(failed.len(), 1);
        assert_eq!(failed[0].owner, "sso-corp");
        assert!(failed[0].error.starts_with("Resource protected by organization SAML"), "{}", failed[0].error);
    }

    #[test]
    fn an_owner_query_searches_that_owner() {
        let dir = temp("search");
        let gh = fake_gh(
            &dir,
            r#"'search repos --limit 20 --json fullName,description,isPrivate,pushedAt,url --owner=acme -- shop') echo '[{"fullName":"acme/shop","description":null,"isPrivate":false,"pushedAt":null,"url":"https://github.com/acme/shop"}]' ;;
*) echo "unexpected: $*" >&2; exit 1 ;;"#,
        );
        let found = search_with(&gh, "acme/shop", &["big".into()], &Memo::default()).expect("search");
        assert_eq!(found.len(), 1, "an owner query asks that owner alone");
        assert_eq!(found[0].full_name, "acme/shop");
        assert!(search_with(&gh, "something else", &[], &Memo::default()).unwrap_err().starts_with("unexpected"));
    }

    #[test]
    fn an_owner_with_a_full_list_is_also_searched_by_name() {
        let dir = temp("full");
        let gh = fake_gh(
            &dir,
            r#"'api --paginate user/orgs --jq .[].login') printf 'big\n' ;;
'repo list ana '*) echo '[]' ;;
'repo list big --limit 1000 '*) awk 'BEGIN { printf "["; for (i = 1; i <= 1000; i++) printf "%s{\"nameWithOwner\":\"big/r%d\",\"url\":\"https://github.com/big/r%d\"}", (i > 1 ? "," : ""), i, i; print "]" }' ;;
'search repos --limit 20 --json fullName,description,isPrivate,pushedAt,url --owner=big -- shop') echo '[{"fullName":"big/shop","url":"https://github.com/big/shop"}]' ;;
'search repos --limit 20 --json fullName,description,isPrivate,pushedAt,url -- shop') echo '[{"fullName":"other/shop","url":"https://github.com/other/shop"},{"fullName":"big/shop","url":"https://github.com/big/shop"}]' ;;
*) echo "unexpected: $*" >&2; exit 1 ;;"#,
        );
        let (repos, failed, truncated) = list(&gh, Some("ana"));
        assert_eq!((repos.len(), failed.len()), (1000, 0));
        assert_eq!(truncated, ["big"]);
        let found = search_with(&gh, "shop", &truncated, &Memo::default()).expect("search");
        let names: Vec<_> = found.iter().map(|one| one.full_name.as_str()).collect();
        assert_eq!(names, ["big/shop", "other/shop"], "the owner's first, once");
    }

    #[test]
    fn a_search_typed_on_asks_github_less() {
        let dir = temp("memo");
        let gh = fake_gh(
            &dir,
            r#"*) echo "$*" >> "$0.log"; case "$*" in
  *'--owner=big -- shop') echo '[{"fullName":"big/shop-front","description":"The store front","url":"https://github.com/big/shop-front"},{"fullName":"big/shop-back","url":"https://github.com/big/shop-back"}]' ;;
  *' -- shop') echo '[{"fullName":"other/shop","url":"https://github.com/other/shop"}]' ;;
  *) echo '[]' ;;
esac ;;"#,
        );
        let asked = || std::fs::read_to_string(dir.join("gh.log")).unwrap_or_default().lines().count();
        let memo = Memo::default();
        let owners = ["big".to_string()];
        assert_eq!(search_with(&gh, "shop", &owners, &memo).unwrap().len(), 3);
        assert_eq!(asked(), 2);
        assert_eq!(search_with(&gh, "Shop", &owners, &memo).unwrap().len(), 3, "the same words: asked lately");
        assert_eq!(asked(), 2);
        let found = search_with(&gh, "shop front", &owners, &memo).unwrap();
        assert_eq!(found.iter().map(|one| one.full_name.as_str()).collect::<Vec<_>>(), ["big/shop-front"]);
        assert_eq!(asked(), 3, "the owner's narrowed from what it had; all of GitHub asked again");
        search_with(&gh, "shopx", &owners, &memo).unwrap();
        assert_eq!(asked(), 5, "nothing it had matches: the owner is asked again");
    }

    #[test]
    fn runs_at_most_eight_at_once_and_keeps_the_order() {
        let running = AtomicUsize::new(0);
        let most = AtomicUsize::new(0);
        let items: Vec<usize> = (0..30).collect();
        let out = at_most(&items, |item| {
            let now = running.fetch_add(1, Ordering::SeqCst) + 1;
            most.fetch_max(now, Ordering::SeqCst);
            std::thread::sleep(Duration::from_millis(20));
            running.fetch_sub(1, Ordering::SeqCst);
            if *item == 7 {
                panic!("one that fails");
            }
            item * 2
        });
        assert!(most.load(Ordering::SeqCst) <= AT_ONCE, "{}", most.load(Ordering::SeqCst));
        assert_eq!(out.len(), 30);
        assert_eq!(out[7], None);
        assert_eq!(out[29], Some(58));
    }

    #[test]
    fn knows_a_github_https_address() {
        assert!(is_github_https("https://github.com/acme/shop.git"));
        assert!(is_github_https("HTTPS://GitHub.com/acme/shop"));
        assert!(!is_github_https("git@github.com:acme/shop.git"));
        assert!(!is_github_https("https://gitlab.com/acme/shop"));
        assert!(!is_github_https("https://github.com.evil.dev/acme/shop"));
    }

    /// `git credential fill` for github.com in `repo`, with no global or
    /// system config.
    fn fill(repo: &Path) -> std::process::Output {
        fill_with(repo, no_gh())
    }

    /// A PATH with what git and the fakes run and no `gh`, which this machine may have beside them.
    fn no_gh() -> &'static str {
        static PATH: std::sync::OnceLock<String> = std::sync::OnceLock::new();
        PATH.get_or_init(|| {
            let dir = crate::test_dir::shared("crew-no-gh");
            std::fs::create_dir_all(&dir).unwrap();
            let path = std::env::var_os("PATH").expect("PATH");
            for tool in ["git", "sh", "cat"] {
                let real = std::env::split_paths(&path).map(|at| at.join(tool)).find(|at| at.is_file()).expect(tool);
                std::os::unix::fs::symlink(real, dir.join(tool)).unwrap();
            }
            dir.to_string_lossy().into_owned()
        })
    }

    /// `fill` with `path` as the PATH git and its helpers see.
    fn fill_with(repo: &Path, path: &str) -> std::process::Output {
        use std::io::Write;
        let mut child = std::process::Command::new("git")
            .arg("-C")
            .arg(repo)
            .args(["credential", "fill"])
            .env("PATH", path)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env_remove("GIT_ASKPASS")
            .env_remove("SSH_ASKPASS")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .expect("git");
        child.stdin.take().unwrap().write_all(b"protocol=https\nhost=github.com\npath=acme/shop.git\n\n").unwrap();
        child.wait_with_output().expect("git")
    }

    fn git_init(dir: &Path) -> PathBuf {
        let repo = dir.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        assert!(std::process::Command::new("git").arg("-C").arg(&repo).args(["init", "-q"]).status().unwrap().success());
        repo
    }

    fn helpers(repo: &Path) -> Vec<String> {
        git_in(repo, &["config", "--local", "--get-all", HELPER_KEY]).unwrap_or_default().lines().map(str::to_string).collect()
    }

    const GIVES: &str = "'auth git-credential get') cat >/dev/null; printf 'username=x-access-token\\npassword=from-gh\\n' ;;";

    #[test]
    fn a_clone_keeps_asking_gh_and_says_when_it_is_gone() {
        let dir = temp("helper");
        let tools = dir.join("it's tools");
        std::fs::create_dir_all(&tools).unwrap();
        let gh = fake_gh(&tools, GIVES);
        let repo = git_init(&dir);
        keep_helper(&repo, &gh).expect("helper");
        keep_helper(&repo, &gh).expect("again, without piling up");
        assert_eq!(helpers(&repo).len(), 2);
        let out = fill(&repo);
        assert!(String::from_utf8_lossy(&out.stdout).contains("password=from-gh"), "{}", String::from_utf8_lossy(&out.stderr));

        std::fs::remove_file(&gh).unwrap();
        let out = fill(&repo);
        assert!(!out.status.success());
        let said = String::from_utf8_lossy(&out.stderr);
        assert!(said.contains(GH_GONE), "{said}");
        assert!(said.contains("told us to quit"), "git stops there, asking no one: {said}");

        // Installed again elsewhere, on the PATH: asked there, as it is.
        let moved = dir.join("moved");
        std::fs::create_dir_all(&moved).unwrap();
        fake_gh(&moved, GIVES);
        let out = fill_with(&repo, &format!("{}:{}", moved.display(), no_gh()));
        assert!(String::from_utf8_lossy(&out.stdout).contains("password=from-gh"), "{}", String::from_utf8_lossy(&out.stderr));

        // Only a GitHub CLI at an absolute path: not a `gh` in whatever folder git runs it from.
        fake_gh(&repo, GIVES);
        let out = std::process::Command::new(helper_file())
            .args(["gh", "get"])
            .current_dir(&repo)
            .env("PATH", no_gh())
            .stdin(std::process::Stdio::null())
            .output()
            .unwrap();
        assert!(!String::from_utf8_lossy(&out.stdout).contains("password="));
        assert!(String::from_utf8_lossy(&out.stderr).contains(GH_GONE));
    }

    #[test]
    fn a_gh_that_gives_nothing_says_to_sign_in_and_stops_git_asking() {
        let dir = temp("signed-out");
        let gh = fake_gh(&dir, "'auth git-credential get') cat >/dev/null; exit 1 ;;");
        let repo = git_init(&dir);
        keep_helper(&repo, &gh).expect("helper");
        let out = fill(&repo);
        assert!(!out.status.success());
        let said = String::from_utf8_lossy(&out.stderr);
        assert!(said.contains(GH_SIGNED_OUT), "{said}");
        assert!(said.contains("told us to quit"), "{said}");
    }

    #[test]
    fn the_helper_file_is_written_again_if_others_can_change_it() {
        let file = write_helper_file().expect("written");
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o775)).unwrap();
        write_helper_file().expect("again");
        assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o7777, 0o755);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), helper_script());
    }

    #[test]
    fn a_helper_for_an_old_path_is_written_again_for_the_new_one() {
        let dir = temp("renew");
        let old = fake_gh(&dir, GIVES);
        let repo = git_init(&dir);
        keep_helper(&repo, &old).expect("helper");
        assert_eq!(renew_helper(&repo, &old), Ok(false), "same path: nothing to write");
        let new = dir.join("new");
        std::fs::create_dir_all(&new).unwrap();
        let new = fake_gh(&new, GIVES);
        std::fs::remove_file(&old).unwrap();
        assert_eq!(renew_helper(&repo, &new), Ok(true));
        assert_eq!(helpers(&repo), ["".to_string(), kept_helper(&new)]);
        assert!(String::from_utf8_lossy(&fill(&repo).stdout).contains("password=from-gh"));

        // The shell function Crew kept before the helper went into a file.
        let before = format!("!f() {{ g={}; \"$g\" auth git-credential \"$@\"; }}; f", quoted(&new));
        git_in(&repo, &["config", "--local", "--replace-all", HELPER_KEY, &before, "^!"]).unwrap();
        assert_eq!(renew_helper(&repo, &new), Ok(true));
        assert_eq!(helpers(&repo), ["".to_string(), kept_helper(&new)]);
        assert!(!kept_helper(&new).contains("auth git-credential"), "git names a file, not a script");

        let own = git_init(&dir.join("own"));
        git_in(&own, &["config", "--local", HELPER_KEY, "osxkeychain"]).unwrap();
        assert_eq!(renew_helper(&own, &new), Ok(false), "a helper the person set stays");
        assert_eq!(helpers(&own), ["osxkeychain"]);
        assert_eq!(renew_helper(&dir.join("nowhere"), &new), Ok(false));
    }
}
