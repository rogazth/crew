//! The files an agent puts in a page's file field (`browser_act` attach). It
//! names them by their paths on its own machine, in its workspace. Its own
//! browser reads them there; the user's gets what is in them, never a path: a
//! path means another file on the user's computer.

use std::path::{Path, PathBuf};

use base64::Engine as _;
use serde_json::{json, Value};

use crate::store::Store;

/// The most files one call gives.
const FILES_MAX: usize = 20;
/// The most they hold together: they cross as one message.
const BYTES_MAX: u64 = 10 * 1024 * 1024;

/// The folders a session's files may come from: its worktree, the workspace's own and those of its repositories.
fn roots(store: &Store, workspace_id: &str, session_id: Option<&str>) -> Result<Vec<PathBuf>, String> {
    let workspace = crate::workspace::get(store, workspace_id.to_string())?.ok_or("Workspace not found")?;
    let worktree =
        session_id.and_then(|id| crate::session::get(store, id.to_string()).ok().flatten()).and_then(|session| session.worktree);
    let all =
        worktree.into_iter().chain([workspace.path, workspace.root]).chain(workspace.repos.into_iter().map(|repo| repo.path));
    Ok(all.filter(|path| !path.is_empty()).filter_map(|path| std::fs::canonicalize(path).ok()).collect())
}

/// Where each of `paths` really is. One that is not a file of the workspace is refused, links followed.
pub fn find(store: &Store, workspace_id: &str, session_id: Option<&str>, paths: &[Value]) -> Result<Vec<PathBuf>, String> {
    if paths.len() > FILES_MAX {
        return Err(format!("attach takes up to {FILES_MAX} files"));
    }
    let roots = roots(store, workspace_id, session_id)?;
    paths
        .iter()
        .map(|path| {
            let given =
                path.as_str().map(str::trim).filter(|path| !path.is_empty()).ok_or("files are paths in your workspace")?;
            let found = if Path::new(given).is_absolute() {
                std::fs::canonicalize(given).ok()
            } else {
                roots.iter().find_map(|root| std::fs::canonicalize(root.join(given)).ok())
            };
            match found {
                Some(real) if !roots.iter().any(|root| real.starts_with(root)) => {
                    Err(format!("{given} is not in your workspace: only its files can be attached."))
                }
                Some(real) if real.is_file() => Ok(real),
                Some(_) => Err(format!("{given} is not a file.")),
                None => Err(format!("{given}: no such file.")),
            }
        })
        .collect()
}

/// What is in them, for a browser on another computer.
pub fn contents(paths: &[Value]) -> Result<Value, String> {
    let mut left = BYTES_MAX;
    let files = paths
        .iter()
        .filter_map(Value::as_str)
        .map(|path| {
            let path = Path::new(path);
            let name = crate::media::sent_name(path).ok_or_else(|| format!("{}: not a file's path.", path.display()))?;
            let size = std::fs::metadata(path).map_err(|e| format!("{name}: {e}"))?.len();
            left = left.checked_sub(size).ok_or_else(|| {
                format!("attach takes up to {} MB in all. Ask the user to add these themselves.", BYTES_MAX >> 20)
            })?;
            let data = std::fs::read(path).map_err(|e| format!("{name}: {e}"))?;
            Ok(json!({ "name": name, "data": base64::engine::general_purpose::STANDARD.encode(data) }))
        })
        .collect::<Result<Vec<Value>, String>>()?;
    Ok(json!(files))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_files_of_the_workspace_are_found_and_links_are_followed() {
        let dir = crate::test_dir::root().join(format!("crew-attach-{}", uuid::Uuid::new_v4()));
        let (inside, outside) = (dir.join("repo"), dir.join("outside"));
        for folder in [&inside, &outside] {
            std::fs::create_dir_all(folder).expect("folder");
        }
        std::fs::write(inside.join("cv.txt"), "me").expect("file");
        std::fs::write(outside.join("key"), "secret").expect("file");
        let store = Store::open(dir.join("crew.sqlite3")).expect("store");
        let workspace = crate::workspace::create(&store, "app".into(), inside.display().to_string()).expect("workspace");
        let find = |path: String| find(&store, &workspace.id, None, &[json!(path)]);

        let found = find("cv.txt".into()).expect("found");
        assert_eq!(find(found[0].display().to_string()).expect("by its whole path"), found);
        assert_eq!(contents(&[json!(found[0])]).expect("read"), json!([{ "name": "cv.txt", "data": "bWU=" }]));
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.join("key"), inside.join("link")).expect("link");
        for path in ["../outside/key".to_string(), "link".into(), outside.join("key").display().to_string()] {
            assert!(find(path.clone()).unwrap_err().contains("not in your workspace"), "{path}");
        }
        assert!(find("gone".into()).unwrap_err().contains("no such file"));
        assert!(find(".".into()).unwrap_err().contains("not a file"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
