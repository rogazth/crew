//! Who is calling a tool. The bridge works it out from the token and nothing
//! else; every tool is handed the answer and decides what that caller may see
//! and do.
//!
//! Three kinds, because they differ in what a tool can promise them:
//! - a bot has turns, so it can be written back to and can carry on after
//!   this one;
//! - a terminal session runs a CLI Crew does not drive: it has no turns, so a
//!   reply to it would reach nobody;
//! - a child is a session another caller started with `start_session`: Crew
//!   drives its turns, and its last message of each one is its report to
//!   whoever started it, so it needs no way to answer and gets no way to start
//!   sessions of its own;
//! - a routine's run is a bot's: it acts as the bot, whose memory, tools and chat are its own, and it
//!   also has what only a run has, the notes of its routine;
//! - the user, from the `crew` command line, is no session at all and names
//!   its workspace on each call.
//!
//! opencode's one shared server is the odd one: its token is per server run,
//! not per session, so a call comes with the opencode session id and the
//! bridge looks up which Crew session Crew bound it to. The caller is that
//! session's, as its own token would have given.

use crew_protocol::BotRef;

use crate::bridge::Bearer;
use crate::session::{self, Session};
use crate::store::Store;

#[derive(Clone, Debug)]
pub enum Caller {
    Bot(Session),
    Terminal(Session),
    Child(Session),
    /// A run of one of `bot`'s routines, in a conversation of its own. It speaks as the bot (`bot` is the
    /// bot's own row, not the run's), and `routine_id` is what lets it keep the routine's notes.
    Routine {
        bot: Session,
        routine_id: String,
    },
    /// `None` when the call named no workspace, or one that resolved to none.
    /// Tools that need one say so through [`Caller::workspace_id`].
    User {
        workspace_id: Option<String>,
    },
}

/// The kind alone, for deciding which tools a caller is shown.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CallerKind {
    Bot,
    Terminal,
    Child,
    /// A bot, in a run of one of its routines.
    Routine,
    User,
}

impl Caller {
    /// Who a bridge bearer is now, read from the store. A session re-read on
    /// every call, so a rename or a new autonomy applies to its next call; the
    /// user in whatever workspace `workspace` names, an id or a path inside
    /// one, or in none.
    pub fn resolve(store: &Store, bearer: &Bearer, workspace: Option<&str>) -> Result<Self, String> {
        match bearer {
            Bearer::Session(id) => {
                let row = session::get(store, id.clone())?.ok_or_else(|| "This session no longer exists in Crew".to_string())?;
                if row.kind == "routine" {
                    return Self::of_run(store, &row);
                }
                Ok(Caller::from_session(row))
            }
            Bearer::User => Ok(Caller::User {
                workspace_id: match workspace {
                    Some(needle) => crate::workspace::resolve(store, needle)?,
                    None => None,
                },
            }),
            // It names no session by itself; the bridge turns it into the
            // session an opencode session id is bound to before asking.
            Bearer::OpencodeHost(_) => {
                Err("The opencode host token speaks for no session by itself: a call has to name a session Crew bound."
                    .to_string())
            }
        }
    }

    /// The bot a run's hidden session is for, speaking from its routine.
    fn of_run(store: &Store, run: &Session) -> Result<Self, String> {
        let bot_id = run.bot_id.clone().unwrap_or_default();
        let bot =
            session::get(store, bot_id)?.ok_or_else(|| "The bot this routine runs for no longer exists in Crew".to_string())?;
        let routine_id = session::routine_of_run(store, &run.id).ok_or_else(|| "This run is over.".to_string())?;
        Ok(Caller::Routine { bot, routine_id })
    }

    /// A session, as the kind its row says it is. A terminal session is one the
    /// user runs a CLI in; everything else Crew drives turn by turn.
    pub fn from_session(session: Session) -> Self {
        match session.kind.as_str() {
            "terminal" => Caller::Terminal(session),
            "child" => Caller::Child(session),
            _ => Caller::Bot(session),
        }
    }

    pub fn kind(&self) -> CallerKind {
        match self {
            Caller::Bot(_) => CallerKind::Bot,
            Caller::Terminal(_) => CallerKind::Terminal,
            Caller::Child(_) => CallerKind::Child,
            Caller::Routine { .. } => CallerKind::Routine,
            Caller::User { .. } => CallerKind::User,
        }
    }

    /// The bot behind the call: a bot itself, or the bot a routine's run speaks as.
    pub fn bot(&self) -> Option<&Session> {
        match self {
            Caller::Bot(session) | Caller::Routine { bot: session, .. } => Some(session),
            _ => None,
        }
    }

    /// The session behind the call; the user has none.
    pub fn session(&self) -> Option<&Session> {
        match self {
            Caller::Bot(session) | Caller::Terminal(session) | Caller::Child(session) => Some(session),
            Caller::Routine { bot, .. } => Some(bot),
            Caller::User { .. } => None,
        }
    }

    pub fn session_id(&self) -> Option<&str> {
        self.session().map(|session| session.id.as_str())
    }

    /// The workspace everything this caller reaches lives in. A session always
    /// has one; the user has one only when the call named it.
    pub fn workspace_id(&self) -> Result<&str, String> {
        match self {
            Caller::Bot(session) | Caller::Terminal(session) | Caller::Child(session) => Ok(&session.workspace_id),
            Caller::Routine { bot, .. } => Ok(&bot.workspace_id),
            Caller::User { workspace_id: Some(id) } => Ok(id),
            Caller::User { workspace_id: None } => {
                Err("No workspace: run this from inside a workspace's folder, or name one with --workspace (an id or a path)."
                    .to_string())
            }
        }
    }

    /// The git worktree a session runs in; `None` is the workspace folder.
    pub fn worktree(&self) -> Option<&str> {
        self.session().and_then(|session| session.worktree.as_deref())
    }

    /// How this caller is named to somebody else: "tab in use by …", "created
    /// by …". Names are the user's and change, so the id rides along.
    pub fn label(&self) -> String {
        match self {
            Caller::Bot(session) | Caller::Routine { bot: session, .. } => format!("{} (bot {})", session.name, session.id),
            Caller::Terminal(session) => format!("{} (terminal {})", session.name, session.id),
            Caller::Child(session) => format!("{} (session {})", session.name, session.id),
            Caller::User { .. } => "the user".to_string(),
        }
    }

    /// `"full"` runs unattended, anything else asks first. The user is the one
    /// who would be asked, so the user has full autonomy.
    pub fn autonomy(&self) -> &str {
        match self {
            Caller::Bot(session) | Caller::Terminal(session) | Caller::Child(session) => &session.autonomy,
            Caller::Routine { bot, .. } => &bot.autonomy,
            Caller::User { .. } => "full",
        }
    }

    pub fn full_autonomy(&self) -> bool {
        self.autonomy() == "full"
    }

    /// What goes on a letter this caller sends. `kind` is what lets the
    /// envelope tell the reader whether a reply can reach the sender.
    pub fn sender(&self) -> BotRef {
        match self {
            Caller::Bot(session) | Caller::Routine { bot: session, .. } => BotRef::bot(session.id.clone(), session.name.clone()),
            Caller::Terminal(session) => {
                BotRef { id: session.id.clone(), name: session.name.clone(), kind: Some("terminal".into()), machine: None }
            }
            Caller::Child(session) => {
                BotRef { id: session.id.clone(), name: session.name.clone(), kind: Some("session".into()), machine: None }
            }
            Caller::User { .. } => BotRef { id: String::new(), name: "You".into(), kind: Some("user".into()), machine: None },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (Store, std::path::PathBuf) {
        let dir = crate::test_dir::root().join(format!("crew-caller-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("dir");
        (Store::open(dir.join("crew.sqlite3")).expect("store"), dir)
    }

    fn user_in(store: &Store, workspace: Option<&str>) -> Option<String> {
        match Caller::resolve(store, &Bearer::User, workspace).expect("resolve") {
            Caller::User { workspace_id } => workspace_id,
            other => panic!("not the user: {other:?}"),
        }
    }

    #[test]
    fn the_user_names_a_workspace_by_id_or_by_a_path_inside_it() {
        let (store, dir) = store();
        let root = dir.join("repo");
        std::fs::create_dir_all(root.join("src/deep")).expect("root");
        let ws = crate::workspace::create(&store, "w".into(), root.to_string_lossy().into()).expect("ws");

        assert_eq!(user_in(&store, Some(&ws.id)), Some(ws.id.clone()));
        assert_eq!(user_in(&store, Some(&root.to_string_lossy())), Some(ws.id.clone()));
        assert_eq!(user_in(&store, Some(&root.join("src/deep").to_string_lossy())), Some(ws.id.clone()));
        assert_eq!(user_in(&store, Some(&dir.to_string_lossy())), None);
        assert_eq!(user_in(&store, Some("nope")), None);
        assert_eq!(user_in(&store, None), None);
    }

    /// A worktree outside the repo, where Crew keeps them, is still the
    /// workspace of the session that runs in it.
    #[test]
    fn a_path_in_a_sessions_worktree_is_that_sessions_workspace() {
        let (store, dir) = store();
        let root = dir.join("repo");
        let tree = dir.join("worktrees/feat");
        std::fs::create_dir_all(&root).expect("root");
        std::fs::create_dir_all(&tree).expect("tree");
        let ws = crate::workspace::create(&store, "w".into(), root.to_string_lossy().into()).expect("ws");
        crate::session::create_in_worktree(
            &store,
            ws.id.clone(),
            "bot".into(),
            "A".into(),
            "claude".into(),
            "".into(),
            "".into(),
            "ask".into(),
            Some(tree.to_string_lossy().into()),
        )
        .expect("session");
        assert_eq!(user_in(&store, Some(&tree.to_string_lossy())), Some(ws.id));
    }

    #[test]
    fn a_session_is_the_kind_its_row_says() {
        let (store, dir) = store();
        let ws = crate::workspace::create(&store, "w".into(), dir.to_string_lossy().into()).expect("ws");
        let make = |kind: &str| {
            crate::session::create(
                &store,
                ws.id.clone(),
                kind.into(),
                "S".into(),
                "claude".into(),
                "".into(),
                "".into(),
                "ask".into(),
            )
            .expect("session")
            .id
        };
        let bot = Caller::resolve(&store, &Bearer::Session(make("bot")), None).expect("bot");
        let shell = Caller::resolve(&store, &Bearer::Session(make("terminal")), Some("elsewhere")).expect("terminal");
        assert_eq!(bot.kind(), CallerKind::Bot);
        assert_eq!(shell.kind(), CallerKind::Terminal);
        // A session's workspace is its own, whatever the call named.
        assert_eq!(shell.workspace_id(), Ok(ws.id.as_str()));
        assert!(Caller::resolve(&store, &Bearer::Session("gone".into()), None).is_err());
        let host = Caller::resolve(&store, &Bearer::OpencodeHost("run".into()), None).unwrap_err();
        assert!(host.contains("speaks for no session by itself"), "{host}");
        assert!(Caller::User { workspace_id: None }.full_autonomy());
    }
}
