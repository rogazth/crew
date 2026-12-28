//! A workspace's git worktrees, read from `git worktree list`. The main
//! checkout comes first, as git lists it; a folder outside git is its own
//! single, branchless worktree.
//!
//! Worktrees Crew makes live in their workspace's own folder
//! (`<root>/.crew/worktrees/<repo>/<branch>`, see `workspace::add_worktree`), out of
//! the repo, so no tool that walks the checkout trips over a second copy of
//! it. Git still records each in the repo's own `.git`, a linked one too.
//! Older ones are under the environment's work dir (`crate::paths::worktrees`).

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub path: String,
    /// Short branch name; `None` on a detached HEAD or outside git.
    pub branch: Option<String>,
    pub main: bool,
    /// Lines added and removed since this worktree forked from the main
    /// checkout's branch, uncommitted edits included. The main checkout counts
    /// only what is uncommitted. 0 when git cannot say.
    pub add: u32,
    pub del: u32,
    /// Entries in `git status`: changed, staged and untracked files.
    pub dirty: u32,
    /// Why git keeps it from being removed or pruned, empty when no reason was
    /// given; `None` when it is not locked. Agents lock the worktrees they work in.
    pub locked: Option<String>,
}

pub fn list(cwd: &str) -> Vec<Worktree> {
    let mut porcelain = git(cwd, &["worktree", "list", "--porcelain"]);
    // A worktree whose folder was deleted without git is an orphan: git forgets
    // it here rather than the sidebar showing a line with nothing behind it.
    // Only then does a listing write; a locked one is never prunable.
    if porcelain.as_deref().is_some_and(has_orphans) && git(cwd, &["worktree", "prune"]).is_some() {
        porcelain = git(cwd, &["worktree", "list", "--porcelain"]);
    }
    let mut listed = porcelain.map(|out| parse(&out)).unwrap_or_default();
    // A repo moved without git leaves each worktree pointing at where it was:
    // git in the worktree then fails, removing it included. The main checkout
    // still knows them, so it points them back.
    if listed.iter().skip(1).any(|tree| detached_from_repo(&tree.path)) {
        git(&listed[0].path, &["worktree", "repair"]);
    }
    if listed.is_empty() {
        return vec![Worktree { path: cwd.to_string(), branch: None, main: true, add: 0, del: 0, dirty: 0, locked: None }];
    }
    let main_head = git(&listed[0].path, &["rev-parse", "HEAD"]).map(|out| out.trim().to_string());
    // A few git calls each; side by side the list costs the slowest worktree,
    // not the sum of them.
    std::thread::scope(|scope| {
        for tree in listed.iter_mut() {
            let main_head = main_head.as_deref();
            scope.spawn(move || count(tree, main_head));
        }
    });
    listed
}

/// Where the repo's worktrees are, the main checkout first: one git call and
/// no counting, for checking a path is one of them.
/// Each worktree's folder and branch, without the diff counts `list` adds.
pub fn branches(cwd: &str) -> Vec<(String, Option<String>)> {
    git(cwd, &["worktree", "list", "--porcelain"])
        .map(|out| parse(&out))
        .unwrap_or_default()
        .into_iter()
        .map(|tree| (tree.path, tree.branch))
        .collect()
}

/// The repo's own git dir, which every worktree shares: `worktrees/` under it
/// holds an entry per linked worktree. `None` outside a repository.
pub fn common_dir(cwd: &str) -> Option<PathBuf> {
    let out = git(cwd, &["rev-parse", "--git-common-dir"])?;
    let dir = out.trim();
    (!dir.is_empty()).then(|| Path::new(cwd).join(dir))
}

/// The branch checked out in `cwd`; `None` outside a repository or on a
/// detached HEAD.
pub fn current_branch(cwd: &str) -> Option<String> {
    git(cwd, &["rev-parse", "--abbrev-ref", "HEAD"])
        .map(|out| out.trim().to_string())
        .filter(|branch| !branch.is_empty() && branch != "HEAD")
}

pub fn paths(cwd: &str) -> Vec<String> {
    git(cwd, &["worktree", "list", "--porcelain"])
        .map(|out| parse(&out).into_iter().map(|tree| tree.path).collect())
        .unwrap_or_default()
}

/// Porcelain output: one block per worktree, blank-line separated. A bare
/// repository has no files to work in, so it never becomes a row.
pub fn parse(porcelain: &str) -> Vec<Worktree> {
    let mut out = Vec::new();
    for block in porcelain.split("\n\n") {
        let mut path = None;
        let mut branch = None;
        let mut locked = None;
        let mut bare = false;
        for line in block.lines() {
            if let Some(rest) = line.strip_prefix("worktree ") {
                path = Some(rest.to_string());
            } else if let Some(rest) = line.strip_prefix("branch ") {
                branch = Some(rest.strip_prefix("refs/heads/").unwrap_or(rest).to_string());
            } else if line == "bare" {
                bare = true;
            } else if line == "locked" || line.starts_with("locked ") {
                locked = Some(line["locked".len()..].trim().to_string());
            }
        }
        if let (Some(path), false) = (path, bare) {
            let main = out.is_empty();
            out.push(Worktree { path, branch, main, add: 0, del: 0, dirty: 0, locked });
        }
    }
    out
}

/// Whether git marks any worktree `prunable`: its folder is gone.
pub fn has_orphans(porcelain: &str) -> bool {
    porcelain.lines().any(|line| line == "prunable" || line.starts_with("prunable "))
}

/// Whether a linked worktree's `.git` file names a folder that is not there.
/// A worktree whose own folder is gone is an orphan, not this.
fn detached_from_repo(path: &str) -> bool {
    std::fs::read_to_string(Path::new(path).join(".git"))
        .ok()
        .and_then(|file| file.strip_prefix("gitdir:").map(|dir| dir.trim().to_string()))
        .is_some_and(|dir| !Path::new(path).join(dir).exists())
}

fn count(tree: &mut Worktree, main_head: Option<&str>) {
    tree.dirty = git(&tree.path, &["status", "--porcelain"]).map(|out| out.lines().count() as u32).unwrap_or(0);
    let base = if tree.main {
        Some("HEAD".to_string())
    } else {
        main_head.and_then(|head| git(&tree.path, &["merge-base", "HEAD", head])).map(|out| out.trim().to_string())
    };
    if let Some(stat) = base.and_then(|base| git(&tree.path, &["diff", "--shortstat", &base])) {
        (tree.add, tree.del) = shortstat(&stat);
    }
}

/// ` 3 files changed, 10 insertions(+), 2 deletions(-)`; either count is left
/// out when it is zero, and the whole line is empty when nothing changed.
pub fn shortstat(line: &str) -> (u32, u32) {
    let mut add = 0;
    let mut del = 0;
    for part in line.trim().split(',') {
        let mut words = part.split_whitespace();
        let Some(n) = words.next().and_then(|n| n.parse().ok()) else { continue };
        match words.next() {
            Some(word) if word.starts_with("insertion") => add = n,
            Some(word) if word.starts_with("deletion") => del = n,
            _ => {}
        }
    }
    (add, del)
}

/// A new worktree of the repo whose main checkout is `path`, in `root`, on
/// `branch`: the branch checked out if it exists, made to track a remote's
/// branch of that name if only a remote has it, otherwise made from the main
/// checkout's HEAD.
pub fn add_under(root: &Path, path: &str, branch: &str) -> Result<Worktree, String> {
    let began = std::time::Instant::now();
    let result = add_in(root, path, branch);
    // The branch is a name the user chose for the work; the path stays out of the line.
    let branch = branch.trim();
    match &result {
        Ok(_) => tracing::info!(branch, took_ms = crate::trace::ms(began.elapsed()), "worktree.created"),
        Err(error) => tracing::warn!(op = "add", branch, error = %crate::trace::error_text(error), "worktree.failed"),
    }
    result
}

fn add_in(root: &Path, path: &str, branch: &str) -> Result<Worktree, String> {
    let branch = branch.trim();
    if branch.is_empty() {
        return Err("Branch name is required".into());
    }
    let main = main_checkout(path)?;
    run(&main, &["check-ref-format", "--branch", branch]).map_err(|_| format!("Not a valid branch name: {branch}"))?;
    let repo = Path::new(&main).file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    let dir = root.join(repo).join(slug(branch));
    if dir.exists() {
        // Asked again after an answer that never came, or after git made it and a hook then failed: the worktree
        // already there on this branch is the one asked for.
        let here = canonical(&dir.to_string_lossy());
        if let Some(made) = list(&main).into_iter().find(|tree| canonical(&tree.path) == here) {
            if made.branch.as_deref() == Some(branch) {
                return Ok(made);
            }
        }
        return Err(format!("{} already exists", dir.display()));
    }
    if let Some(parent) = dir.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    }
    let target = dir.to_string_lossy().into_owned();
    if has_ref(&main, &format!("refs/heads/{branch}")) {
        run(&main, &["worktree", "add", &target, branch])?;
    } else if let Some(remote) = remote_branch(&main, branch) {
        run(&main, &["worktree", "add", "--track", "-b", branch, &target, &remote])?;
    } else {
        run(&main, &["worktree", "add", "-b", branch, &target, "HEAD"])?;
    }
    // Git records the path resolved, so the row is looked up rather than built:
    // the path it carries is the one every later listing will show.
    let made = canonical(&target);
    list(&main)
        .into_iter()
        .find(|tree| canonical(&tree.path) == made)
        .ok_or_else(|| format!("git made {target} but does not list it"))
}

/// Removes a linked worktree and returns its path as git lists it. `repo` is
/// any checkout of the same repo: git runs there, so a worktree whose folder
/// is gone can still go. The main checkout is the repo itself and is never
/// removed; a worktree with changes nobody committed, or one a tool locked,
/// is removed only when `force` says to throw them away or break the lock.
pub fn remove(repo: &str, path: &str, force: bool) -> Result<String, String> {
    remove_then(repo, path, force, |_| {})
}

/// `remove`, calling `before` with the worktree's path as git lists it once every check passed and before git runs:
/// what must stop for the folder to go stops only when it will go. A worktree already gone, neither listed nor on
/// disk, counts as removed: a second try after an answer that never came finishes instead of failing.
pub fn remove_then(repo: &str, path: &str, force: bool, before: impl FnOnce(&str)) -> Result<String, String> {
    let result = remove_in(repo, path, force, before);
    match &result {
        Ok(_) => tracing::info!(force, "worktree.removed"),
        Err(error) => tracing::warn!(op = "remove", force, error = %crate::trace::error_text(error), "worktree.failed"),
    }
    result
}

fn remove_in(repo: &str, path: &str, force: bool, before: impl FnOnce(&str)) -> Result<String, String> {
    let trees = run(repo, &["worktree", "list", "--porcelain"])
        .or_else(|_| run(path, &["worktree", "list", "--porcelain"]))
        .map(|out| parse(&out))
        .map_err(|_| format!("{path} is not a git worktree"))?;
    let wanted = canonical(path);
    let Some(tree) = trees.iter().find(|tree| canonical(&tree.path) == wanted) else {
        if Path::new(path).exists() {
            return Err(format!("{path} is not a git worktree"));
        }
        before(path);
        return Ok(path.to_string());
    };
    if tree.main {
        return Err("The main checkout cannot be removed".into());
    }
    let dirty = git(&tree.path, &["status", "--porcelain"]).is_some_and(|out| !out.trim().is_empty());
    if dirty && !force {
        return Err(format!("{path} has uncommitted changes"));
    }
    if let (Some(reason), false) = (&tree.locked, force) {
        return Err(if reason.is_empty() { format!("{path} is locked") } else { format!("{path} is locked: {reason}") });
    }
    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    // Git breaks a lock only when asked twice.
    if force && tree.locked.is_some() {
        args.push("--force");
    }
    args.push(&tree.path);
    before(&tree.path);
    run(&trees[0].path, &args)?;
    Ok(tree.path.clone())
}

/// The main checkout of the repo `path` is in, whichever worktree `path` is.
pub fn main_checkout(path: &str) -> Result<String, String> {
    let out = run(path, &["worktree", "list", "--porcelain"]).map_err(|_| format!("{path} is not a git repository"))?;
    parse(&out).into_iter().next().map(|tree| tree.path).ok_or_else(|| format!("{path} has no checkout to branch from"))
}

/// A branch as one folder name: `feat/avatars` is `feat-avatars`.
pub fn slug(branch: &str) -> String {
    branch.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') { c } else { '-' }).collect()
}

fn has_ref(dir: &str, name: &str) -> bool {
    run(dir, &["show-ref", "--verify", "--quiet", name]).is_ok()
}

/// The remote-tracking ref for `branch`, from `origin` when it has one, else
/// from the first remote that does. Only what was last fetched is known.
fn remote_branch(dir: &str, branch: &str) -> Option<String> {
    let remotes = git(dir, &["remote"])?;
    let mut remotes: Vec<&str> = remotes.lines().map(str::trim).filter(|r| !r.is_empty()).collect();
    remotes.sort_by_key(|remote| *remote != "origin");
    remotes.into_iter().map(|remote| format!("refs/remotes/{remote}/{branch}")).find(|name| has_ref(dir, name))
}

fn canonical(path: &str) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| PathBuf::from(path))
}

fn git(dir: &str, args: &[&str]) -> Option<String> {
    run(dir, args).ok()
}

/// How long a quick git step may take: a listing, a ref check, a status.
const QUICK: Duration = Duration::from_secs(30);
/// How long adding or removing a worktree may take: a big checkout, LFS
/// downloading in the smudge filter, a slow `post-checkout` hook.
const SLOW: Duration = Duration::from_secs(10 * 60);

/// Stdout on success; git's own complaint, without its `fatal: `, otherwise.
fn run(dir: &str, args: &[&str]) -> Result<String, String> {
    let within = if matches!(args, ["worktree", "add" | "remove", ..]) { SLOW } else { QUICK };
    run_within(dir, args, within)
}

/// `run`, stopping git (and the hooks it started) once `within` passes. Git
/// never asks for a password here: Crew has no terminal to ask in, and a
/// question nobody sees would hold the call until the deadline.
pub(crate) fn run_within(dir: &str, args: &[&str], within: Duration) -> Result<String, String> {
    use std::io::Read;
    use std::os::unix::process::CommandExt;
    use std::process::Stdio;
    let mut child = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        // A listing refreshes on its own; it must never hold the index lock a
        // commit in the user's terminal is about to ask for.
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env_remove("GIT_ASKPASS")
        .env_remove("SSH_ASKPASS")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0)
        .spawn()
        .map_err(|e| format!("git: {e}"))?;
    // Read as it comes, so a full pipe never stalls git. A hook may leave a
    // helper holding the pipes open after git exits: what it wrote by then is
    // what counts, so the readers are not waited on past a moment.
    let drain = |pipe: Option<Box<dyn Read + Send>>| {
        let said = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let into = said.clone();
        let reader = std::thread::spawn(move || {
            let Some(mut pipe) = pipe else { return };
            let mut chunk = [0u8; 8192];
            while let Ok(read @ 1..) = pipe.read(&mut chunk) {
                into.lock().unwrap_or_else(|e| e.into_inner()).extend_from_slice(&chunk[..read]);
            }
        });
        (said, reader)
    };
    let (stdout, out_reader) = drain(child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>));
    let (stderr, err_reader) = drain(child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>));
    let deadline = Instant::now() + within;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => break None,
        }
    };
    let Some(status) = status else {
        crate::child_stop::stop(&mut child, Duration::ZERO);
        let step = args.iter().take(2).copied().collect::<Vec<_>>().join(" ");
        return Err(format!(
            "git {step} did not finish within {} and was stopped. If the repository needs a sign-in, sign in to it outside Crew first.",
            spoken(within)
        ));
    };
    let settled = Instant::now() + Duration::from_millis(500);
    while !(out_reader.is_finished() && err_reader.is_finished()) && Instant::now() < settled {
        std::thread::sleep(Duration::from_millis(10));
    }
    let take =
        |said: &std::sync::Mutex<Vec<u8>>| String::from_utf8_lossy(&said.lock().unwrap_or_else(|e| e.into_inner())).into_owned();
    if status.success() {
        return Ok(take(&stdout));
    }
    let stderr = take(&stderr);
    let message = stderr
        .lines()
        .filter(|line| !line.starts_with("Preparing worktree"))
        .map(|line| line.strip_prefix("fatal: ").or(line.strip_prefix("error: ")).unwrap_or(line))
        .collect::<Vec<_>>()
        .join("\n");
    Err(if message.trim().is_empty() { format!("git {} failed", args.join(" ")) } else { message.trim().to_string() })
}

/// A deadline in words: "10 minutes", "30 seconds".
fn spoken(within: Duration) -> String {
    let secs = within.as_secs();
    match secs {
        60 => "a minute".into(),
        s if s % 60 == 0 => format!("{} minutes", s / 60),
        1 => "a second".into(),
        s => format!("{s} seconds"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(path: &str, branch: Option<&str>, main: bool) -> Worktree {
        Worktree { path: path.into(), branch: branch.map(Into::into), main, add: 0, del: 0, dirty: 0, locked: None }
    }

    fn temp(prefix: &str) -> PathBuf {
        let dir = crate::test_dir::root().join(format!("{prefix}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::canonicalize(dir).unwrap()
    }

    fn sh(dir: &Path, args: &[&str]) {
        let status = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(["-c", "user.name=crew", "-c", "user.email=crew@test", "-c", "commit.gpgsign=false"])
            .args(args)
            .output()
            .unwrap();
        assert!(status.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&status.stderr));
    }

    /// A repo named `app` on `main`, one commit of a ten-line file.
    fn repo() -> PathBuf {
        let dir = temp("crew-repo").join("app");
        std::fs::create_dir_all(&dir).unwrap();
        sh(&dir, &["init", "-q", "-b", "main"]);
        std::fs::write(dir.join("notes.txt"), (1..=10).map(|n| format!("{n}\n")).collect::<String>()).unwrap();
        sh(&dir, &["add", "."]);
        sh(&dir, &["commit", "-q", "-m", "init"]);
        dir
    }

    fn at(path: &Path) -> String {
        path.to_string_lossy().into_owned()
    }

    /// A worktree made, removed or refused leaves its branch name and a line of why;
    /// the folder it lives in is not written.
    #[test]
    fn worktrees_made_removed_and_refused_are_traced_by_branch_without_the_path() {
        use crate::trace::capture;
        capture::install();
        let repo = repo();
        let root = temp("crew-trees");
        let name = format!("trace-{}", &uuid::Uuid::new_v4().to_string()[..8]);
        let tree = add_under(&root, &at(&repo), &name).expect("add");
        let made = capture::expect("worktree.created", "branch", &name);
        assert!(made.fields.values().all(|v| !v.contains("crew-trees")), "{made:?}");
        // The branch is checked out in it already: a second one on the same name, somewhere else, is refused.
        assert!(add_under(&temp("crew-trees"), &at(&repo), &name).is_err());
        let refused = capture::expect("worktree.failed", "branch", &name);
        assert_eq!((refused.get("op"), refused.level), (Some("add"), tracing::Level::WARN));
        // A name git will not take.
        assert!(add_under(&root, &at(&repo), "bad name~").is_err());
        capture::expect("worktree.failed", "branch", "bad name~");
        // Removing it, and the main checkout, which cannot go.
        remove(&at(&repo), &tree.path, false).expect("remove");
        assert!(!capture::all("worktree.removed").is_empty());
        let error = remove(&at(&repo), &at(&repo), false).unwrap_err();
        let kept = capture::all("worktree.failed")
            .into_iter()
            .find(|e| e.get("op") == Some("remove") && e.get("error") == Some(error.as_str()));
        assert!(kept.is_some());
    }

    #[test]
    fn the_main_checkout_leads_and_branches_lose_their_ref_prefix() {
        let porcelain = "worktree /repo\nHEAD abc\nbranch refs/heads/master\n\nworktree /wt/feat\nHEAD def\nbranch refs/heads/feat/avatars\n\nworktree /wt/detached\nHEAD 123\ndetached\n";
        assert_eq!(
            parse(porcelain),
            vec![
                row("/repo", Some("master"), true),
                row("/wt/feat", Some("feat/avatars"), false),
                row("/wt/detached", None, false),
            ]
        );
    }

    #[test]
    fn a_bare_repository_is_not_a_worktree() {
        let porcelain = "worktree /repo.git\nbare\n\nworktree /wt/main\nHEAD abc\nbranch refs/heads/main\n";
        assert_eq!(parse(porcelain), vec![row("/wt/main", Some("main"), true)]);
    }

    #[test]
    fn a_folder_outside_git_is_one_branchless_worktree() {
        let path = at(&temp("crew-wt"));
        assert_eq!(list(&path), vec![row(&path, None, true)]);
    }

    #[test]
    fn shortstat_reads_whichever_counts_git_printed() {
        assert_eq!(shortstat(" 3 files changed, 10 insertions(+), 2 deletions(-)\n"), (10, 2));
        assert_eq!(shortstat(" 1 file changed, 1 insertion(+)\n"), (1, 0));
        assert_eq!(shortstat(" 1 file changed, 4 deletions(-)\n"), (0, 4));
        assert_eq!(shortstat(""), (0, 0));
    }

    #[test]
    fn a_branch_becomes_one_folder_name() {
        assert_eq!(slug("feat/avatars"), "feat-avatars");
        assert_eq!(slug("fix/socket replay:2"), "fix-socket-replay-2");
        assert_eq!(slug("v1.2_rc-3"), "v1.2_rc-3");
    }

    #[test]
    fn a_new_branch_forks_from_the_main_checkout_under_the_repo_name() {
        let repo = repo();
        let root = temp("crew-wt-root");

        let made = add_under(&root, &at(&repo), "feat/avatars").expect("add");

        assert_eq!(made.path, at(&root.join("app").join("feat-avatars")));
        assert_eq!((made.branch.as_deref(), made.main), (Some("feat/avatars"), false));
        assert!(Path::new(&made.path).join("notes.txt").is_file());
        let listed = list(&at(&repo));
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[1].path, made.path, "add and list disagree on the path");
    }

    #[test]
    fn a_branch_that_exists_is_checked_out_not_recreated() {
        let repo = repo();
        let root = temp("crew-wt-root");
        sh(&repo, &["branch", "old-work"]);

        let made = add_under(&root, &at(&repo), "old-work").expect("add");

        assert_eq!(made.branch.as_deref(), Some("old-work"));
        let again = add_under(&temp("crew-wt-root"), &at(&repo), "old-work");
        // Older git says "already checked out at", newer "already used by worktree at".
        assert!(again.is_err_and(|e| e.contains("'old-work' is already")), "one branch in two worktrees");
    }

    #[test]
    fn a_branch_only_a_remote_has_is_tracked_not_forked_from_head() {
        let upstream = repo();
        sh(&upstream, &["checkout", "-q", "-b", "feat/remote"]);
        std::fs::write(upstream.join("remote.txt"), "from the remote\n").unwrap();
        sh(&upstream, &["add", "."]);
        sh(&upstream, &["commit", "-q", "-m", "remote work"]);
        sh(&upstream, &["checkout", "-q", "main"]);
        let clone = temp("crew-clone").join("app");
        sh(&upstream, &["clone", "-q", &at(&upstream), &at(&clone)]);
        let root = temp("crew-wt-root");

        let made = add_under(&root, &at(&clone), "feat/remote").expect("add");

        assert_eq!(made.branch.as_deref(), Some("feat/remote"));
        assert!(Path::new(&made.path).join("remote.txt").is_file(), "forked from HEAD, not the remote");
        let upstream_of = run(&made.path, &["rev-parse", "--abbrev-ref", "@{upstream}"]).expect("upstream");
        assert_eq!(upstream_of.trim(), "origin/feat/remote");
    }

    #[test]
    fn adding_refuses_what_it_cannot_make() {
        let repo = repo();
        let root = temp("crew-wt-root");
        add_under(&root, &at(&repo), "taken").expect("first");

        // The folder another branch's worktree would take, there already and not that branch's worktree.
        std::fs::create_dir_all(root.join("app").join("held")).unwrap();
        let occupied = add_under(&root, &at(&repo), "held");
        assert!(occupied.is_err_and(|e| e.contains("already exists")), "a folder was reused");
        let outside = add_under(&root, &at(&temp("crew-plain")), "feat");
        assert!(outside.is_err_and(|e| e.contains("not a git repository")));
        let invalid = add_under(&root, &at(&repo), "bad..name");
        assert!(invalid.is_err_and(|e| e.contains("Not a valid branch name")));
        assert!(add_under(&root, &at(&repo), "  ").is_err());
    }

    /// Committed work since the fork counts, and so does what is not committed
    /// yet; the main checkout counts only the latter.
    #[test]
    fn counts_run_from_the_fork_point_and_include_uncommitted_edits() {
        let repo = repo();
        let root = temp("crew-wt-root");
        let tree = PathBuf::from(add_under(&root, &at(&repo), "feat").expect("add").path);
        std::fs::write(tree.join("added.txt"), "a\nb\nc\n").unwrap();
        sh(&tree, &["add", "."]);
        sh(&tree, &["commit", "-q", "-m", "three lines"]);
        std::fs::write(tree.join("notes.txt"), (1..=9).map(|n| format!("{n}\n")).collect::<String>()).unwrap();
        std::fs::write(tree.join("scratch.txt"), "untracked\n").unwrap();
        // The main checkout moving on must not count against the worktree.
        std::fs::write(repo.join("later.txt"), "x\n").unwrap();
        sh(&repo, &["add", "."]);
        sh(&repo, &["commit", "-q", "-m", "later"]);
        std::fs::write(repo.join("notes.txt"), "rewritten\n").unwrap();

        let listed = list(&at(&repo));

        let feat = listed.iter().find(|t| t.branch.as_deref() == Some("feat")).expect("feat");
        assert_eq!((feat.add, feat.del, feat.dirty), (3, 1, 2));
        let main = &listed[0];
        assert_eq!((main.add, main.del, main.dirty), (1, 10, 1));
    }

    /// Git keeps the worktree when its `post-checkout` hook fails and still answers with the hook's failure; asked
    /// again, the worktree it made on that branch is the answer.
    #[test]
    fn adding_again_after_a_failed_hook_returns_the_worktree_git_made() {
        use std::os::unix::fs::PermissionsExt;
        let repo = repo();
        let root = temp("crew-wt-root");
        let hook = repo.join(".git/hooks/post-checkout");
        std::fs::write(&hook, "#!/bin/sh\nexit 1\n").unwrap();
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();

        assert!(add_under(&root, &at(&repo), "feat/hooked").is_err(), "the hook's failure is said");
        let again = add_under(&root, &at(&repo), "feat/hooked").expect("the second try finds what git made");

        assert_eq!(again.path, at(&root.join("app").join("feat-hooked")));
        assert_eq!(again.branch.as_deref(), Some("feat/hooked"));
        assert_eq!(list(&at(&repo)).len(), 2, "no second worktree");
    }

    /// The first try removed it and its answer never came: the second finishes, so what was kept for it goes too.
    #[test]
    fn removing_a_worktree_already_gone_finishes() {
        let repo = repo();
        let root = temp("crew-wt-root");
        let path = add_under(&root, &at(&repo), "feat").expect("add").path;
        remove(&at(&repo), &path, false).expect("first");

        assert_eq!(remove(&at(&repo), &path, false).expect("second"), path);
        // A folder that is there and is no worktree is still refused.
        let plain = at(&temp("crew-plain"));
        assert!(remove(&at(&repo), &plain, true).is_err_and(|e| e.contains("not a git worktree")));
    }

    /// What must stop for a worktree to go stops only once every check passed.
    #[test]
    fn a_refused_removal_stops_nothing_first() {
        let repo = repo();
        let root = temp("crew-wt-root");
        let path = add_under(&root, &at(&repo), "feat").expect("add").path;
        std::fs::write(Path::new(&path).join("notes.txt"), "changed\n").unwrap();
        let mut stopped = Vec::new();

        let refused = remove_then(&at(&repo), &path, false, |tree| stopped.push(tree.to_string()));
        assert!(refused.is_err_and(|e| e.contains("uncommitted")));
        assert!(stopped.is_empty(), "stopped before the refusal: {stopped:?}");
        let main = remove_then(&at(&repo), &at(&repo), true, |tree| stopped.push(tree.to_string()));
        assert!(main.is_err() && stopped.is_empty(), "the main checkout's processes were stopped");

        remove_then(&at(&repo), &path, true, |tree| stopped.push(tree.to_string())).expect("forced");
        assert_eq!(stopped, vec![path]);
    }

    #[test]
    fn the_main_checkout_is_never_removed() {
        let repo = repo();
        let refused = remove(&at(&repo), &at(&repo), true);
        assert!(refused.is_err_and(|e| e.contains("main checkout")));
        assert!(repo.join("notes.txt").is_file());
    }

    #[test]
    fn a_dirty_worktree_goes_only_when_forced() {
        let repo = repo();
        let root = temp("crew-wt-root");
        let path = add_under(&root, &at(&repo), "feat").expect("add").path;
        std::fs::write(Path::new(&path).join("notes.txt"), "changed\n").unwrap();

        let kept = remove(&at(&repo), &path, false);
        assert!(kept.is_err_and(|e| e.contains("uncommitted")), "unsaved work was thrown away");
        assert!(Path::new(&path).is_dir());

        assert_eq!(remove(&at(&repo), &path, true).expect("forced"), path);
        assert!(!Path::new(&path).exists());
        assert_eq!(list(&at(&repo)).len(), 1);
    }

    #[test]
    fn a_clean_worktree_is_removed_and_its_branch_kept() {
        let repo = repo();
        let root = temp("crew-wt-root");
        let path = add_under(&root, &at(&repo), "feat").expect("add").path;

        remove(&at(&repo), &path, false).expect("remove");

        assert!(!Path::new(&path).exists());
        sh(&repo, &["show-ref", "--verify", "--quiet", "refs/heads/feat"]);
    }

    #[test]
    fn removing_what_is_not_a_worktree_says_so() {
        let plain = at(&temp("crew-plain"));
        assert!(remove(&plain, &plain, false).is_err_and(|e| e.contains("not a git worktree")));
    }

    #[test]
    fn a_worktree_whose_folder_is_gone_is_pruned_from_git_and_the_list() {
        let repo = repo();
        let root = temp("crew-wt-root");
        let kept = add_under(&root, &at(&repo), "kept").expect("add").path;
        let gone = add_under(&root, &at(&repo), "gone").expect("add").path;
        std::fs::remove_dir_all(&gone).unwrap();

        let paths: Vec<_> = list(&at(&repo)).into_iter().map(|tree| tree.path).collect();

        assert_eq!(paths, vec![at(&repo), kept]);
        let porcelain = run(&at(&repo), &["worktree", "list", "--porcelain"]).unwrap();
        assert!(!porcelain.contains(&gone), "git still records the orphan: {porcelain}");
        sh(&repo, &["show-ref", "--verify", "--quiet", "refs/heads/gone"]);
    }

    #[test]
    fn a_repo_moved_without_git_is_reconnected_to_its_worktrees() {
        let repo = repo();
        let root = temp("crew-wt-root");
        let tree = add_under(&root, &at(&repo), "feat").expect("add").path;
        let moved = temp("crew-moved").join("app");
        std::fs::rename(&repo, &moved).unwrap();
        assert!(run(&tree, &["status"]).is_err(), "the worktree still finds the repo it was moved from");

        let listed = list(&at(&moved));

        assert_eq!(listed.iter().map(|t| t.path.clone()).collect::<Vec<_>>(), vec![at(&moved), tree.clone()]);
        assert_eq!(remove(&tree, &tree, false).expect("remove"), tree);
        assert!(!Path::new(&tree).exists());
    }

    #[test]
    fn a_locked_worktree_is_kept_though_its_folder_is_gone() {
        let repo = repo();
        let root = temp("crew-wt-root");
        let offline = add_under(&root, &at(&repo), "offline").expect("add").path;
        sh(&repo, &["worktree", "lock", &offline]);
        std::fs::remove_dir_all(&offline).unwrap();

        list(&at(&repo));

        let porcelain = run(&at(&repo), &["worktree", "list", "--porcelain"]).unwrap();
        assert!(porcelain.contains(&offline), "a locked worktree was pruned: {porcelain}");
    }

    /// Agents lock the worktrees they work in, often on a detached HEAD.
    #[test]
    fn a_locked_worktree_goes_only_when_forced_and_says_why_it_stayed() {
        let repo = repo();
        let root = temp("crew-wt-root");
        let path = root.join("agent-1");
        sh(&repo, &["worktree", "add", "-q", "--detach", &at(&path)]);
        sh(&repo, &["worktree", "lock", "--reason", "claude agent", &at(&path)]);
        let path = at(&path);

        let listed = list(&at(&repo));
        let agent = listed.iter().find(|t| t.path == path).expect("listed");
        assert_eq!((agent.branch.as_deref(), agent.locked.as_deref()), (None, Some("claude agent")));

        let kept = remove(&at(&repo), &path, false);
        assert!(kept.is_err_and(|e| e.ends_with("is locked: claude agent")));
        assert!(Path::new(&path).is_dir());

        assert_eq!(remove(&at(&repo), &path, true).expect("forced"), path);
        assert!(!Path::new(&path).exists());
        assert_eq!(list(&at(&repo)).len(), 1);
    }

    #[test]
    fn a_locked_worktree_whose_folder_is_gone_is_removed_from_the_repo() {
        let repo = repo();
        let root = temp("crew-wt-root");
        let offline = add_under(&root, &at(&repo), "offline").expect("add").path;
        sh(&repo, &["worktree", "lock", &offline]);
        std::fs::remove_dir_all(&offline).unwrap();

        assert!(remove(&at(&repo), &offline, false).is_err_and(|e| e.ends_with("is locked")));
        assert_eq!(remove(&at(&repo), &offline, true).expect("forced"), offline);

        assert_eq!(list(&at(&repo)).len(), 1);
    }

    #[test]
    fn a_lock_and_its_reason_are_read_off_the_listing() {
        let trees = parse("worktree /a\nHEAD 1\nbranch refs/heads/main\n\nworktree /b\nHEAD 2\ndetached\nlocked\n\nworktree /c\nHEAD 3\ndetached\nlocked claude session x (pid 9)\n");
        let locks: Vec<_> = trees.iter().map(|t| t.locked.as_deref()).collect();
        assert_eq!(locks, vec![None, Some(""), Some("claude session x (pid 9)")]);
    }

    #[test]
    fn orphans_are_read_off_the_prunable_line() {
        assert!(has_orphans("worktree /a\nHEAD 1\nbranch refs/heads/main\n\nworktree /b\nHEAD 2\nprunable gitdir file points to non-existent location\n"));
        assert!(!has_orphans("worktree /a\nHEAD 1\nbranch refs/heads/main\n\nworktree /b\nHEAD 2\nlocked\n"));
    }

    fn hook(repo: &Path, name: &str, body: &str) {
        use std::os::unix::fs::PermissionsExt;
        let path = repo.join(".git/hooks").join(name);
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    /// A hook that waits forever, as one waiting on a password or a network
    /// that never answers would: git is stopped at the deadline, the hook with
    /// it, and the call says why instead of hanging.
    #[test]
    fn a_git_step_that_hangs_is_stopped_at_its_deadline() {
        let repo = repo();
        let pid = repo.parent().unwrap().join("hook-pid");
        hook(&repo, "post-checkout", &format!("echo $$ > '{}'; sleep 60", pid.display()));
        let target = repo.parent().unwrap().join("slow");
        let started = Instant::now();
        let error = run_within(&at(&repo), &["worktree", "add", "-b", "slow", &at(&target), "HEAD"], Duration::from_secs(1))
            .expect_err("stopped");
        assert!(started.elapsed() < Duration::from_secs(20), "waited {:?}", started.elapsed());
        assert!(error.contains("did not finish within a second"), "{error}");
        // The hook went with git.
        let pid: i32 = std::fs::read_to_string(pid).unwrap().trim().parse().unwrap();
        // SAFETY: signal 0 only asks whether the process is there.
        assert_ne!(unsafe { libc::kill(pid, 0) }, 0, "the hook outlived git");
    }

    /// Git runs with nowhere to ask for a password: no terminal prompt and no
    /// askpass helper, so a remote that wants one fails at once.
    #[test]
    fn git_never_asks_for_a_password() {
        let repo = repo();
        let seen = repo.parent().unwrap().join("env");
        hook(&repo, "post-checkout", &format!("echo \"$GIT_TERMINAL_PROMPT|$GIT_ASKPASS|$SSH_ASKPASS\" > '{}'", seen.display()));
        let target = repo.parent().unwrap().join("asked");
        run(&at(&repo), &["worktree", "add", "-b", "asked", &at(&target), "HEAD"]).expect("made");
        assert_eq!(std::fs::read_to_string(seen).unwrap().trim(), "0||");
    }

    /// A helper a hook leaves running with git's pipes open does not hold the
    /// answer: git is done, so the call is.
    #[test]
    fn a_helper_left_holding_the_pipes_does_not_hold_the_answer() {
        let repo = repo();
        hook(&repo, "post-checkout", "(sleep 30 &) ; echo checked out");
        let target = repo.parent().unwrap().join("helper");
        let started = Instant::now();
        run(&at(&repo), &["worktree", "add", "-b", "helper", &at(&target), "HEAD"]).expect("made");
        assert!(started.elapsed() < Duration::from_secs(10), "waited {:?}", started.elapsed());
    }
}
