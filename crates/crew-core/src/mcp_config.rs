//! A fingerprint of the files each CLI reads its MCP servers from, so a session
//! can tell, before it sends a message, that the user added, changed or
//! removed a server since it last looked (plan job 15).
//!
//! The fingerprint is of what names the servers, not of whole files: Claude
//! rewrites `~/.claude.json` all the time (its start count, its history, its
//! caches) and Codex rewrites `config.toml` for the folders it trusts, and a
//! hash of those files would change on every turn, which reloads the tools and
//! writes the session's whole prompt cache again. A file that is missing, or
//! one that cannot be read, fingerprints as nothing.
//!
//! What each CLI does on a change is in `turns.rs` (`claude_plan`), `turns/codex.rs`,
//! `turns/opencode.rs` and `turns/grok.rs`; what `reload_plugins` was measured
//! to do for Claude is in `docs/ARCHITECTURE.md` ("MCP servers added while a
//! session is open").

use std::path::{Path, PathBuf};

use serde_json::Value;
use sha2::{Digest, Sha256};

/// `dir`, then each folder above it: where a project's own config can be.
fn ancestors(dir: &str) -> impl Iterator<Item = PathBuf> + '_ {
    Path::new(dir).ancestors().map(Path::to_path_buf)
}

fn read(path: &Path) -> Option<String> {
    std::fs::read_to_string(path).ok()
}

/// The hash of the parts, in order. A part with no server in it is left out,
/// so a file that has none is as a file that is not there: a user who removes
/// their last server, or deletes the file, gets the same change.
fn digest(parts: &[(String, String)]) -> String {
    let mut hasher = Sha256::new();
    for (label, text) in parts.iter().filter(|(_, text)| !text.trim().is_empty()) {
        hasher.update(label.as_bytes());
        hasher.update([0]);
        hasher.update(text.as_bytes());
        hasher.update([0]);
    }
    hasher.finalize().iter().take(8).map(|byte| format!("{byte:02x}")).collect()
}

/// The `mcpServers` of a JSON file, as compact text. A file that is not JSON
/// stands as its text, so a change in it still shows.
fn json_servers(text: &str, at: &[&str]) -> String {
    match serde_json::from_str::<Value>(text) {
        Ok(mut value) => {
            for key in at {
                value = value.get(*key).cloned().unwrap_or(Value::Null);
            }
            // `{}` is what the CLI writes for a folder it first runs in: no server.
            match value.get("mcpServers") {
                Some(servers) if servers.as_object().is_some_and(|servers| !servers.is_empty()) => servers.to_string(),
                _ => String::new(),
            }
        }
        Err(_) => text.to_string(),
    }
}

/// Where Claude keeps its own config, which is where the servers added with
/// `claude mcp add` go (`--scope user` and `--scope local`). With a config
/// folder (`CLAUDE_CONFIG_DIR`, or a workspace's account) it is
/// `<folder>/.claude.json`, and otherwise `~/.claude.json`: beside `~/.claude`,
/// not in it. Measured on 2.1.x.
pub fn claude_json(account: Option<PathBuf>, env_dir: Option<PathBuf>, home: Option<PathBuf>) -> Option<PathBuf> {
    match account.or(env_dir) {
        Some(dir) => Some(dir.join(".claude.json")),
        None => home.map(|home| home.join(".claude.json")),
    }
}

/// The files [`claude`] reads, that exist.
pub fn claude_files(config: Option<&Path>, cwds: &[String]) -> Vec<PathBuf> {
    let project = cwds.first().into_iter().flat_map(|cwd| ancestors(cwd)).map(|dir| dir.join(".mcp.json"));
    config.map(Path::to_path_buf).into_iter().chain(project).filter(|path| path.is_file()).collect()
}

/// Whether any of the files was written within `window`. Claude keeps what it
/// read of a config file for about a second, so a reload this soon after a
/// write may still see the old one.
pub fn written_within(files: &[PathBuf], window: std::time::Duration) -> bool {
    files
        .iter()
        .filter_map(|file| std::fs::metadata(file).ok()?.modified().ok())
        .any(|at| at.elapsed().is_ok_and(|age| age < window))
}

/// Claude's: the user's servers (`mcpServers`), the ones local to this folder
/// (`projects[cwd].mcpServers`), and every `.mcp.json` from `cwd` up. What the
/// user switched off (`disabledMcpServers`) and what they approved are not in
/// it: Crew's own panel changes those, in the process.
pub fn claude(config: Option<&Path>, cwds: &[String]) -> String {
    let mut parts = Vec::new();
    if let Some(text) = config.and_then(read) {
        parts.push(("user".to_string(), json_servers(&text, &[])));
        for cwd in cwds {
            parts.push((format!("local {cwd}"), json_servers(&text, &["projects", cwd])));
        }
    }
    if let Some(cwd) = cwds.first() {
        for dir in ancestors(cwd) {
            if let Some(text) = read(&dir.join(".mcp.json")) {
                parts.push((format!("project {}", dir.display()), json_servers(&text, &[])));
            }
        }
    }
    digest(&parts)
}

/// The lines of a TOML file that belong to the tables `mcp_servers` and
/// `mcp_servers.<name>[.<sub>]`, with comments and blanks left out, and the
/// top-level `mcp_servers = ...` keys. Read as lines, not as TOML: nothing in
/// Crew parses TOML, and a table's header is all that is needed to tell where
/// it starts.
fn toml_servers(text: &str) -> String {
    let mut out = String::new();
    let mut inside = false;
    let mut top_level = true;
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if line.starts_with('[') {
            top_level = false;
            let name = line.trim_start_matches('[').split(']').next().unwrap_or("").trim();
            let name = name.replace(['"', '\''], "");
            inside = name == "mcp_servers" || name.starts_with("mcp_servers.");
        }
        if inside || (top_level && line.starts_with("mcp_servers")) {
            out.push_str(line);
            out.push('\n');
        }
    }
    out
}

/// Codex's (and grok's, which has the same tables): the user's `config.toml`
/// in its folder, and a `.<cli>/config.toml` from `cwd` up.
fn toml_cli(home: Option<&Path>, project_dir: &str, cwd: &str) -> String {
    let mut parts = Vec::new();
    if let Some(text) = home.and_then(|home| read(&home.join("config.toml"))) {
        parts.push(("user".to_string(), toml_servers(&text)));
    }
    for dir in ancestors(cwd) {
        if let Some(text) = read(&dir.join(project_dir).join("config.toml")) {
            parts.push((format!("project {}", dir.display()), toml_servers(&text)));
        }
    }
    digest(&parts)
}

/// Codex's `[mcp_servers.*]` in `$CODEX_HOME/config.toml` and `.codex/config.toml`.
pub fn codex(home: Option<&Path>, cwd: &str) -> String {
    toml_cli(home, ".codex", cwd)
}

/// Grok's `[mcp_servers.*]` in `~/.grok/config.toml` and `./.grok/config.toml`
/// (`grok mcp add --scope user|project`).
pub fn grok(home: Option<&Path>, cwd: &str) -> String {
    toml_cli(home, ".grok", cwd)
}

/// opencode's config files, whole: it keeps its servers under `mcp` in the same
/// JSON (with comments) as everything else, and does not rewrite the file
/// itself. `config` is the user's folder (`~/.config/opencode`), and a project
/// has `opencode.json[c]` or `.opencode/opencode.json[c]` from `cwd` up.
pub fn opencode(config: Option<&Path>, cwd: &str) -> String {
    let mut parts = Vec::new();
    let names = ["opencode.json", "opencode.jsonc"];
    if let Some(dir) = config {
        for name in names {
            if let Some(text) = read(&dir.join(name)) {
                parts.push((format!("user {name}"), text));
            }
        }
    }
    for dir in ancestors(cwd) {
        for sub in ["", ".opencode"] {
            for name in names {
                let path = dir.join(sub).join(name);
                if let Some(text) = read(&path) {
                    parts.push((format!("project {}", path.display()), text));
                }
            }
        }
    }
    digest(&parts)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let dir = crate::test_dir::root().join(format!("crew-mcp-config-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn cwds(dir: &Path) -> Vec<String> {
        vec![dir.to_string_lossy().into_owned()]
    }

    #[test]
    fn claude_json_is_beside_the_config_folder_or_in_the_home() {
        let home = Some(PathBuf::from("/home/dev"));
        assert_eq!(claude_json(None, None, home.clone()), Some(PathBuf::from("/home/dev/.claude.json")));
        assert_eq!(claude_json(None, Some("/acc/env".into()), home.clone()), Some(PathBuf::from("/acc/env/.claude.json")));
        // A workspace's account wins over the daemon's own folder.
        assert_eq!(
            claude_json(Some("/acc/ws".into()), Some("/acc/env".into()), home),
            Some(PathBuf::from("/acc/ws/.claude.json"))
        );
        assert_eq!(claude_json(None, None, None), None);
    }

    #[test]
    fn nothing_to_read_is_a_fingerprint_that_holds() {
        let root = dir("none");
        let nothing = claude(None, &cwds(&root));
        assert_eq!(nothing, claude(Some(&root.join("absent.json")), &cwds(&root)));
        assert_eq!(nothing, codex(Some(&root), &root.to_string_lossy()));
        assert_eq!(nothing, opencode(Some(&root), &root.to_string_lossy()));
    }

    /// A file with no server in it is as no file: the last server removed, or
    /// the file deleted, is the same change, and a config that never had one
    /// is not a change when Claude first writes it.
    #[test]
    fn a_file_written_a_moment_ago_is_recent_and_one_long_ago_is_not() {
        let root = dir("recent");
        let file = root.join(".claude.json");
        std::fs::write(&file, "{}").unwrap();
        let files = claude_files(Some(&file), &cwds(&root));
        assert_eq!(files, vec![file.clone()]);
        assert!(written_within(&files, std::time::Duration::from_secs(2)));
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(60);
        std::fs::File::options().write(true).open(&file).unwrap().set_modified(old).unwrap();
        assert!(!written_within(&files, std::time::Duration::from_secs(2)));
        assert!(!written_within(&[], std::time::Duration::from_secs(2)));
    }

    #[test]
    fn a_file_without_servers_is_as_no_file() {
        let root = dir("empty");
        let file = root.join(".claude.json");
        let nothing = claude(Some(&file), &cwds(&root));
        std::fs::write(&file, r#"{"numStartups": 1, "mcpServers": {}}"#).unwrap();
        assert_eq!(
            nothing,
            claude(Some(&file), &cwds(&root)),
            "an empty object is no server: Claude writes one for a new folder"
        );
        std::fs::write(&file, r#"{"numStartups": 1}"#).unwrap();
        assert_eq!(nothing, claude(Some(&file), &cwds(&root)));
        std::fs::write(root.join("config.toml"), "model = \"x\"\n[projects.\"/a\"]\ntrust_level = \"t\"\n").unwrap();
        assert_eq!(codex(None, &root.to_string_lossy()), codex(Some(&root), &root.to_string_lossy()));
    }

    #[test]
    fn a_server_added_changed_or_removed_in_claude_json_changes_it() {
        let root = dir("claude-json");
        let file = root.join(".claude.json");
        let at = |text: &str| {
            std::fs::write(&file, text).unwrap();
            claude(Some(&file), &cwds(&root))
        };
        let none = at(r#"{"numStartups": 1}"#);
        let added = at(r#"{"numStartups": 1, "mcpServers": {"a": {"command": "x"}}}"#);
        assert_ne!(none, added);
        let changed = at(r#"{"numStartups": 1, "mcpServers": {"a": {"command": "y"}}}"#);
        assert_ne!(added, changed);
        assert_eq!(none, at(r#"{"numStartups": 1}"#), "removed is where it began");
    }

    /// Claude rewrites its config for its own reasons: that is not a new server.
    #[test]
    fn what_claude_rewrites_for_itself_leaves_it_as_it_was() {
        let root = dir("claude-noise");
        let file = root.join(".claude.json");
        let cwd = root.to_string_lossy().into_owned();
        let at = |text: String| {
            std::fs::write(&file, text).unwrap();
            claude(Some(&file), std::slice::from_ref(&cwd))
        };
        let servers = r#""mcpServers": {"a": {"command": "x", "args": ["1"]}}"#;
        let before = at(format!(r#"{{"numStartups": 1, {servers}, "projects": {{"{cwd}": {{"lastCost": 0.5}}}}}}"#));
        let after = at(format!(
            r#"{{"projects": {{"{cwd}": {{"lastCost": 9, "disabledMcpServers": ["a"], "enabledMcpjsonServers": ["b"]}}}}, {servers}, "numStartups": 400, "tipsHistory": {{"x": 1}}}}"#
        ));
        assert_eq!(before, after);
    }

    #[test]
    fn a_server_local_to_the_folder_changes_it_and_one_of_another_folder_does_not() {
        let root = dir("claude-local");
        let file = root.join(".claude.json");
        let cwd = root.to_string_lossy().into_owned();
        let at = |text: String| {
            std::fs::write(&file, text).unwrap();
            claude(Some(&file), std::slice::from_ref(&cwd))
        };
        let none = at("{}".into());
        let elsewhere = at(r#"{"projects": {"/elsewhere": {"mcpServers": {"a": {"command": "x"}}}}}"#.into());
        assert_eq!(none, elsewhere);
        let here = at(format!(r#"{{"projects": {{"{cwd}": {{"mcpServers": {{"a": {{"command": "x"}}}}}}}}}}"#));
        assert_ne!(none, here);
    }

    #[test]
    fn a_project_mcp_json_from_the_folder_or_above_changes_it() {
        let root = dir("claude-project");
        let sub = root.join("a/b");
        std::fs::create_dir_all(&sub).unwrap();
        let cwd = sub.to_string_lossy().into_owned();
        let none = claude(None, std::slice::from_ref(&cwd));
        std::fs::write(root.join(".mcp.json"), r#"{"mcpServers": {"p": {"command": "x"}}}"#).unwrap();
        let above = claude(None, std::slice::from_ref(&cwd));
        assert_ne!(none, above);
        std::fs::write(sub.join(".mcp.json"), r#"{"mcpServers": {"q": {"command": "y"}}}"#).unwrap();
        assert_ne!(above, claude(None, std::slice::from_ref(&cwd)));
        // A file that is not JSON still shows its change.
        std::fs::write(sub.join(".mcp.json"), "{ not json").unwrap();
        let broken = claude(None, std::slice::from_ref(&cwd));
        std::fs::write(sub.join(".mcp.json"), "{ not json either").unwrap();
        assert_ne!(broken, claude(None, std::slice::from_ref(&cwd)));
    }

    #[test]
    fn toml_servers_keep_the_mcp_tables_and_nothing_else() {
        let text = "model = \"gpt\"\n\n# a comment\n[projects.\"/w\"]\ntrust_level = \"trusted\"\n\n[mcp_servers.notion]\ncommand = \"npx\"\nargs = [\"-y\", \"x\"]\n\n[mcp_servers.notion.env]\nTOKEN = \"t\"\n\n[features]\nfast = true\n\n[mcp_serversx]\nno = 1\n";
        assert_eq!(
            toml_servers(text),
            "[mcp_servers.notion]\ncommand = \"npx\"\nargs = [\"-y\", \"x\"]\n[mcp_servers.notion.env]\nTOKEN = \"t\"\n"
        );
        assert_eq!(toml_servers("mcp_servers = {}\n[a]\nb = 1\n"), "mcp_servers = {}\n");
        assert_eq!(toml_servers("[\"mcp_servers\".x]\ny = 1\n"), "[\"mcp_servers\".x]\ny = 1\n");
    }

    #[test]
    fn codex_changes_with_its_servers_and_not_with_the_folders_it_trusts() {
        let root = dir("codex");
        let cwd = root.join("w");
        std::fs::create_dir_all(&cwd).unwrap();
        let cwd = cwd.to_string_lossy().into_owned();
        let at = |text: &str| {
            std::fs::write(root.join("config.toml"), text).unwrap();
            codex(Some(&root), &cwd)
        };
        let before = at("model = \"a\"\n");
        assert_eq!(before, at("model = \"b\"\n[projects.\"/x\"]\ntrust_level = \"trusted\"\n"));
        let added = at("model = \"a\"\n[mcp_servers.n]\ncommand = \"npx\"\n");
        assert_ne!(before, added);
        assert_ne!(added, at("[mcp_servers.n]\ncommand = \"uvx\"\n"));
        // And one the project has.
        let project = Path::new(&cwd).join(".codex");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(project.join("config.toml"), "[mcp_servers.p]\ncommand = \"x\"\n").unwrap();
        assert_ne!(added, codex(Some(&root), &cwd));
    }

    #[test]
    fn grok_reads_its_own_folders() {
        let root = dir("grok");
        let cwd = root.to_string_lossy().into_owned();
        let none = grok(Some(&root), &cwd);
        std::fs::write(root.join("config.toml"), "[mcp_servers.g]\ncommand = \"x\"\n").unwrap();
        assert_ne!(none, grok(Some(&root), &cwd));
        // Codex's folder is not grok's.
        let other = dir("grok-other");
        std::fs::create_dir_all(other.join(".codex")).unwrap();
        std::fs::write(other.join(".codex/config.toml"), "[mcp_servers.g]\ncommand = \"x\"\n").unwrap();
        assert_eq!(none, grok(None, &other.to_string_lossy()));
    }

    #[test]
    fn opencode_changes_with_any_of_its_config_files() {
        let root = dir("opencode");
        let config = root.join("config");
        let project = root.join("p");
        std::fs::create_dir_all(&config).unwrap();
        std::fs::create_dir_all(&project).unwrap();
        let cwd = project.to_string_lossy().into_owned();
        let none = opencode(Some(&config), &cwd);
        std::fs::write(config.join("opencode.json"), r#"{"mcp": {"a": {"type": "local", "command": ["x"]}}}"#).unwrap();
        let user = opencode(Some(&config), &cwd);
        assert_ne!(none, user);
        std::fs::write(project.join("opencode.jsonc"), "// mine\n{\"mcp\": {}}").unwrap();
        assert_ne!(user, opencode(Some(&config), &cwd));
    }
}
