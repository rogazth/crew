use super::*;
use crate::media::TEST_PNG;

/// A workspace with a folder of its own, and the sessions a test needs in it.
struct Desk {
    store: Store,
    workspace: String,
    root: PathBuf,
    /// The person's own folder, outside everything of the workspace's.
    theirs: PathBuf,
}

fn desk() -> Desk {
    let theirs = crate::test_dir::root().join(format!("crew-library-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&theirs).unwrap();
    let store = Store::open(theirs.join("crew.sqlite3")).expect("store");
    let project = theirs.join("project");
    std::fs::create_dir_all(&project).unwrap();
    let name = format!("Desk {}", uuid::Uuid::new_v4());
    let workspace = crate::workspace::create(&store, name, project.to_string_lossy().into()).expect("workspace").id;
    let root = store.with(|conn| crate::placement::own_folder(conn, &workspace)).unwrap().expect("a folder");
    Desk { store, workspace, root, theirs }
}

impl Desk {
    fn session(&self, kind: &str, name: &str) -> Session {
        session::create(
            &self.store,
            self.workspace.clone(),
            kind.into(),
            name.into(),
            "claude".into(),
            "claude-opus-5".into(),
            "".into(),
            "full".into(),
        )
        .expect("session")
    }

    fn library(&self) -> PathBuf {
        crate::placement::own_dir(&self.root, "library")
    }

    fn in_library(&self) -> Vec<String> {
        let mut names: Vec<String> = entries(&self.library()).iter().map(|path| leaf(&path.to_string_lossy())).collect();
        names.sort();
        names
    }

    fn rows(&self) -> Vec<Row> {
        self.store
            .with(|conn| {
                conn.prepare(&format!("SELECT {COLUMNS} FROM library_files WHERE gone = 0 ORDER BY id"))?
                    .query_map([], row_of)?
                    .collect()
            })
            .unwrap()
    }

    fn write(&self, name: &str, body: &[u8]) -> String {
        let path = self.theirs.join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, body).unwrap();
        path.to_string_lossy().into_owned()
    }

    fn call(&self, session: &Session, args: Value) -> Result<Value, String> {
        tool(&self.store, &Caller::from_session(session.clone()), &args)
    }

    /// Moves every row's date back.
    fn age(&self, days: u64) {
        let ms = Duration::from_secs(days * 24 * 3600).as_millis() as i64;
        self.store
            .with(|conn| {
                conn.execute("UPDATE library_files SET sent_at = sent_at - ?1, days_from = MAX(days_from - ?1, 0)", [ms])
            })
            .unwrap();
    }
}

/// The images are one folder for every test of the process, and a sweep clears whoever's: the tests that run one
/// go one at a time.
fn alone() -> MutexGuard<'static, ()> {
    static SWEEPING: Mutex<()> = Mutex::new(());
    SWEEPING.lock().unwrap_or_else(|e| e.into_inner())
}

fn days_ago(days: u64) -> SystemTime {
    SystemTime::now() - Duration::from_secs(days * 24 * 3600)
}

fn png() -> Vec<u8> {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.decode(TEST_PNG).unwrap()
}

/// A paste, as the composer leaves it.
fn pasted(body: &str) -> AttachedFile {
    use base64::Engine as _;
    let path = crate::files::write_temp("png", &base64::engine::general_purpose::STANDARD.encode(body), None).unwrap();
    crate::mailbox::file_at(&path)
}

fn one(files: Vec<AttachedFile>) -> AttachedFile {
    assert_eq!(files.len(), 1);
    files.into_iter().next().unwrap()
}

#[test]
fn a_paste_goes_into_the_library_under_a_name_a_person_reads() {
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let first = pasted("first");
    let kept = one(received(&desk.store, &me, vec![first.clone()]));
    assert_eq!((kept.name.as_str(), kept.kind.clone()), ("image.png", Some(AttachedFileKind::Image)));
    assert_eq!(Path::new(&kept.path), desk.library().join("image.png"));
    assert_eq!(std::fs::read(&kept.path).unwrap(), b"first");
    assert!(Path::new(&first.path).exists(), "the composer still shows it from where it left it");
    let second = one(received(&desk.store, &me, vec![pasted("second")]));
    assert_eq!(second.name, "image-2.png");
    let rows = desk.rows();
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().all(|row| row.copy && row.keep && row.direction == FROM_USER));
    std::fs::remove_file(&first.path).unwrap();
    assert_eq!(std::fs::read(&kept.path).unwrap(), b"first", "it outlives the paste");
}

#[test]
fn the_same_file_again_is_held_once_and_its_days_start_again() {
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let paste = pasted("same");
    let first = one(received(&desk.store, &me, vec![paste.clone()]));
    desk.age(20);
    let before = desk.rows()[0].sent_at;
    // The same message again after a failure, the same bytes pasted anew, and the library's own path.
    for again in [paste, pasted("same"), first.clone()] {
        assert_eq!(one(received(&desk.store, &me, vec![again])).path, first.path);
    }
    let rows = desk.rows();
    assert_eq!((rows.len(), desk.in_library()), (1, vec!["image.png".to_string()]));
    assert!(rows[0].sent_at > before);
    // Another conversation's is its own: one clears or deletes without the other.
    let other = desk.session("terminal", "Other");
    let theirs = one(received(&desk.store, &other, vec![first.clone()]));
    assert_eq!(theirs.name, "image-2.png");
    desk.call(&other, json!({ "action": "delete", "file": theirs.path })).unwrap();
    assert!(Path::new(&first.path).exists());
}

#[test]
fn a_copy_changed_since_is_not_taken_for_what_was_sent() {
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let first = one(received(&desk.store, &me, vec![pasted("original")]));
    std::fs::remove_file(&first.path).unwrap();
    std::fs::write(&first.path, "edited").unwrap();
    let again = one(received(&desk.store, &me, vec![pasted("original")]));
    assert_ne!(again.path, first.path);
    assert_eq!(std::fs::read(&again.path).unwrap(), b"original");
    assert_eq!(std::fs::read(&first.path).unwrap(), b"edited");
}

#[test]
fn a_file_of_the_persons_own_is_noted_and_never_touched() {
    let _alone = alone();
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let path = desk.write("Contract 2026.pdf", b"%PDF");
    let file = crate::mailbox::file_at(&path);
    for _ in 0..2 {
        assert_eq!(received(&desk.store, &me, vec![file.clone()]), vec![file.clone()], "it goes as it came");
    }
    let rows = desk.rows();
    assert_eq!((rows.len(), rows[0].copy, rows[0].path.as_str()), (1, false, path.as_str()));
    assert!(desk.in_library().is_empty());
    let said = desk.call(&me, json!({ "action": "delete", "file": path })).unwrap();
    assert!(said.as_str().unwrap().contains("The user's own file is where it was"), "{said}");
    assert!(desk.rows().is_empty() && Path::new(&path).exists());

    received(&desk.store, &me, vec![file]);
    keeping(&desk, &["f2"], false);
    desk.age(31);
    assert_eq!(sweep(&desk.store).unwrap().records, 1);
    assert!(desk.rows().is_empty() && Path::new(&path).exists(), "only its record expires");
}

#[test]
fn what_is_the_workspaces_already_is_not_noted() {
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let in_project = desk.write("project/src/main.rs", b"fn main() {}");
    let in_root = desk.root.join("notes.md");
    std::fs::create_dir_all(&desk.root).unwrap();
    std::fs::write(&in_root, "notes").unwrap();
    let files: Vec<AttachedFile> =
        [in_project.as_str(), in_root.to_str().unwrap(), desk.theirs.to_str().unwrap(), "/no/such/file"]
            .into_iter()
            .map(crate::mailbox::file_at)
            .collect();
    assert_eq!(received(&desk.store, &me, files.clone()), files);
    assert!(desk.rows().is_empty() && desk.in_library().is_empty());
}

#[test]
fn a_queued_messages_files_are_taken_in_by_path() {
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let paste = pasted("queued").path;
    let mine = desk.write("list.csv", b"a,b");
    let paths = received_paths(&desk.store, &me.id, vec![paste.clone(), mine.clone()]).unwrap();
    assert_eq!(paths, [desk.library().join("image.png").to_string_lossy().into_owned(), mine]);
    assert_eq!(received_paths(&desk.store, "gone", vec![paste.clone()]).unwrap(), [paste]);
}

#[test]
fn what_an_agent_sends_is_copied_and_marked() {
    let desk = desk();
    let bot = desk.session("bot", "Lead");
    let report = desk.write("report.pdf", b"%PDF one");
    let sent_now = |keep| sent(&desk.store, &bot, std::slice::from_ref(&report), keep).unwrap();
    let first = one(sent_now(false));
    assert_eq!((first.name.as_str(), first.path.as_str()), ("report.pdf", desk.library().join("report.pdf").to_str().unwrap()));
    assert_eq!(one(sent_now(true)).path, first.path, "the same report is the same file");
    let rows = desk.rows();
    assert_eq!((rows.len(), rows[0].keep, rows[0].direction.as_str()), (1, true, FROM_AGENT));
    sent_now(false);
    assert!(desk.rows()[0].keep, "kept once is kept");
    // Written again: another file, and the first message still opens the first.
    std::fs::write(&report, b"%PDF two").unwrap();
    let second = one(sent_now(false));
    assert_eq!(second.name, "report.pdf");
    assert_eq!(second.path, desk.library().join("report-2.pdf").to_str().unwrap());
    assert_eq!(std::fs::read(&first.path).unwrap(), b"%PDF one");
}

#[test]
fn a_send_that_cannot_go_whole_leaves_nothing() {
    let desk = desk();
    let bot = desk.session("bot", "Lead");
    let paths = [desk.write("a.txt", b"a"), "/no/such/file.pdf".into()];
    let refused = sent(&desk.store, &bot, &paths, false).unwrap_err();
    assert!(refused.contains("/no/such/file.pdf: no such file"), "{refused}");
    assert!(desk.rows().is_empty() && desk.in_library().is_empty());
}

#[test]
fn the_tool_lists_keeps_and_deletes_only_the_callers_files() {
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let other = desk.session("terminal", "Other");
    let mine = one(sent(&desk.store, &me, &[desk.write("mine.txt", b"mine")], false).unwrap());
    let theirs = one(sent(&desk.store, &other, &[desk.write("theirs.txt", b"theirs")], false).unwrap());
    received(&desk.store, &me, vec![crate::mailbox::file_at(&desk.write("own.txt", b"own"))]);

    let list = desk.call(&me, json!({ "action": "list" })).unwrap();
    let files = list["files"].as_array().unwrap();
    assert_eq!(files.len(), 2, "{list}");
    assert_eq!((files[0]["name"].as_str(), files[0]["from"].as_str()), (Some("own.txt"), Some("user")));
    assert_eq!((files[0]["original"].as_bool(), files[0].get("expires")), (Some(true), None));
    assert_eq!((files[1]["from"].as_str(), files[1]["path"].as_str()), (Some("you"), Some(mine.path.as_str())));
    assert!(files[1]["expires"].is_string());

    let id = files[1]["id"].as_str().unwrap();
    desk.call(&me, json!({ "action": "keep", "file": id })).unwrap();
    assert_eq!(desk.call(&me, json!({ "action": "list" })).unwrap()["files"][1]["kept"], true);
    for action in ["keep", "delete"] {
        let refused = desk.call(&me, json!({ "action": action, "file": theirs.path })).unwrap_err();
        assert!(refused.contains("not a file of this conversation"), "{refused}");
    }
    desk.call(&me, json!({ "action": "delete", "file": id })).unwrap();
    assert!(!Path::new(&mine.path).exists() && Path::new(&theirs.path).exists());
    assert!(desk.call(&me, json!({ "action": "delete" })).unwrap_err().contains("file is required"));
    assert!(desk.call(&me, json!({ "action": "drop" })).unwrap_err().contains("list, keep or delete"));
    assert!(tool(&desk.store, &Caller::User { workspace_id: None }, &json!({ "action": "list" })).is_err());
}

#[test]
fn a_bots_files_are_the_same_from_any_of_its_sessions() {
    let desk = desk();
    let bot = desk.session("bot", "Lead");
    let run = Session { id: desk.session("terminal", "run").id, kind: "routine".into(), ..bot.clone() };
    let file = one(sent(&desk.store, &run, &[desk.write("digest.md", b"hi")], false).unwrap());
    let list = desk.call(&bot, json!({ "action": "list" })).unwrap();
    assert_eq!(list["files"][0]["path"], json!(file.path));
}

#[test]
fn a_file_outlives_the_conversation_it_went_through() {
    let _alone = alone();
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let file = one(sent(&desk.store, &me, &[desk.write("report.md", b"hi")], false).unwrap());
    session::delete(&desk.store, me.id).unwrap();
    let held: (Option<String>, String) = desk
        .store
        .with(|conn| conn.query_row("SELECT session_id, agent FROM library_files", [], |row| Ok((row.get(0)?, row.get(1)?))))
        .unwrap();
    assert_eq!(held, (None, "Design".into()));
    assert!(Path::new(&file.path).exists());
    desk.age(31);
    assert_eq!(sweep(&desk.store).unwrap().files, 1, "and still expires");
    assert!(!Path::new(&file.path).exists());
}

#[test]
fn thirty_days_clear_a_file_unless_it_is_kept() {
    let _alone = alone();
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let send = |name: &str, keep| one(sent(&desk.store, &me, &[desk.write(name, name.as_bytes())], keep).unwrap()).path;
    let (plain, kept) = (send("plain.txt", false), send("kept.txt", true));
    desk.age(29);
    assert_eq!(sweep(&desk.store).unwrap().files, 0);
    desk.age(2);
    let fresh = send("fresh.txt", false);
    assert_eq!(sweep(&desk.store).unwrap().files, 1);
    assert_eq!([&plain, &kept, &fresh].map(|path| Path::new(path).exists()), [false, true, true]);
    assert_eq!(desk.rows().len(), 2);
}

fn keeping(desk: &Desk, files: &[&str], keep: bool) -> LibraryUndo {
    let files = files.iter().map(|id| id.to_string()).collect();
    super::keep(&desk.store, &LibraryKeep { workspace_id: desk.workspace.clone(), files, keep }).unwrap()
}

#[test]
fn a_file_let_go_of_has_all_its_days_again_and_undoing_gives_back_the_ones_it_had() {
    let _alone = alone();
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let made = one(sent(&desk.store, &me, &[desk.write("plan.txt", b"plan")], false).unwrap()).path;
    let told = || all(&desk.store, of(&me)).files.remove(0);
    let first = told();
    assert_eq!((first.kept, first.expires_at), (Some(false), Some(first.sent_at + KEEP.as_millis() as i64)));

    desk.age(29);
    let due = told().expires_at;
    let was = keeping(&desk, &["f1", "f99"], true);
    assert_eq!(was.files, [LibraryFileWas { id: "f1".into(), folder: None, kept: Some(false), expires_at: due }]);
    assert!(keeping(&desk, &["f1"], true).files.is_empty(), "it was kept already");
    assert_eq!((told().kept, told().expires_at), (Some(true), None));
    desk.age(20);
    sweep(&desk.store).unwrap();
    assert!(Path::new(&made).exists());

    // Let go of when its first days were long over.
    let before = now_millis();
    let kept = keeping(&desk, &["f1"], false);
    assert_eq!((kept.files[0].kept, kept.files[0].expires_at), (Some(true), None));
    assert!(told().expires_at.unwrap() >= before + KEEP.as_millis() as i64);
    sweep(&desk.store).unwrap();
    assert!(Path::new(&made).exists());

    assert_eq!(undo(&desk.store, &kept).unwrap(), ["f1"]);
    assert_eq!(told().kept, Some(true));
    assert_eq!(undo(&desk.store, &was).unwrap(), ["f1"]);
    assert_eq!((told().kept, told().expires_at), (Some(false), due));
    desk.age(2);
    sweep(&desk.store).unwrap();
    assert!(!Path::new(&made).exists());
    assert!(undo(&desk.store, &was).unwrap().is_empty(), "it is gone");
}

#[test]
fn what_the_person_gives_stays_until_they_let_go_of_it() {
    let _alone = alone();
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let paste = one(received(&desk.store, &me, vec![pasted("mine")]));
    let own = desk.write("letter.txt", b"mine too");
    received(&desk.store, &me, vec![crate::mailbox::file_at(&own)]);
    desk.age(400);
    assert_eq!(sweep(&desk.store).unwrap(), Swept::default());

    keeping(&desk, &["f1", "f2"], false);
    // Sent again it is not kept for that.
    received(&desk.store, &me, vec![paste.clone()]);
    assert_eq!(desk.rows().iter().map(|row| row.keep).collect::<Vec<_>>(), [false, false]);
    desk.age(31);
    sweep(&desk.store).unwrap();
    assert!(desk.rows().is_empty() && !Path::new(&paste.path).exists() && Path::new(&own).exists());
}

#[test]
fn a_library_is_changed_only_from_its_own_workspace() {
    let desk = desk();
    let me = desk.session("terminal", "Design");
    sent(&desk.store, &me, &[desk.write("plan.txt", b"plan")], false).unwrap();
    let ask = LibraryKeep { workspace_id: "another".into(), files: vec!["f1".into()], keep: true };
    assert!(super::keep(&desk.store, &ask).unwrap().files.is_empty());
    assert!(super::keep(&desk.store, &LibraryKeep { files: vec!["plan".into()], ..ask }).is_err());
    let was = LibraryUndo { workspace_id: desk.workspace.clone(), folders: vec!["Quotes".into()], files: vec![] };
    assert!(undo(&desk.store, &was).is_err(), "it has no folders to put back");
}

/// What the person gave when nothing told them it would go does not.
#[test]
fn a_library_from_before_keeps_what_the_person_gave() {
    let desk = desk();
    let me = desk.session("terminal", "Design");
    received(&desk.store, &me, vec![pasted("mine")]);
    sent(&desk.store, &me, &[desk.write("plan.txt", b"plan")], false).unwrap();
    desk.store
        .with(|conn| {
            conn.execute_batch("ALTER TABLE library_files DROP COLUMN days_from; UPDATE library_files SET keep = 0;")?;
            migrate_v75(conn)
        })
        .unwrap();
    assert_eq!(desk.rows().iter().map(|row| (row.keep, row.days_from)).collect::<Vec<_>>(), [(true, 0), (false, 0)]);
}

#[test]
fn screenshots_and_images_go_by_the_same_days() {
    let _alone = alone();
    let desk = desk();
    let media = media::dir();
    let new = crate::placement::own_dir(&desk.root, "screenshots");
    // A folder of the person's by the same name.
    let theirs = desk.root.join("screenshots");
    let sent_home = media::sent_dir().join(format!("{:032x}", rand()));
    for folder in [&media, &new, &theirs, &sent_home] {
        std::fs::create_dir_all(folder).unwrap();
    }
    let at = |folder: &Path, name: String, days: u64| {
        let path = folder.join(name);
        std::fs::write(&path, "x").unwrap();
        date_as(&path, days_ago(days));
        path
    };
    let shot = || format!("{}.png", uuid::Uuid::new_v4());
    let content = || format!("{:032x}.png", rand());
    let old = [at(&media, content(), 31), at(&new, shot(), 31), at(&sent_home, "report.pdf".into(), 31)];
    let stay = [
        at(&media, content(), 29),
        at(&new, shot(), 29),
        at(&theirs, shot(), 400),
        // Named by an MD5, as many exports are: not one of Crew's names.
        at(&new, content(), 400),
        at(&new, "notes.txt".into(), 400),
        at(&media, "theme.png".into(), 400),
    ];
    let half = at(&media, format!("x.{}.part", uuid::Uuid::new_v4()), 2);
    sweep(&desk.store).unwrap();
    assert!(old.iter().all(|path| !path.exists()), "{old:?}");
    assert!(stay.iter().all(|path| path.exists()), "{stay:?}");
    assert!(!sent_home.exists() && !half.exists());
}

fn rand() -> u128 {
    uuid::Uuid::new_v4().as_u128()
}

/// An image shown again was written once, long ago: its date is the last time it was shown.
#[test]
fn an_image_shown_again_starts_its_days_again() {
    let _alone = alone();
    use base64::Engine as _;
    let desk = desk();
    let bytes = [png(), rand().to_le_bytes().to_vec()].concat();
    let data = base64::engine::general_purpose::STANDARD.encode(bytes);
    let show = |at: Option<SystemTime>| {
        let at = at.map(|at| at.duration_since(UNIX_EPOCH).unwrap().as_millis() as i64);
        PathBuf::from(media::save("image/png", &data, at).expect("an image").path)
    };
    let path = show(None);
    date_as(&path, days_ago(40));
    show(None);
    sweep(&desk.store).unwrap();
    assert!(path.exists());
    // Read again from an old history: neither newer nor back.
    show(Some(days_ago(40)));
    assert!(!expired(dated(&path).unwrap(), SystemTime::now()), "its date never goes back");
    std::fs::remove_file(&path).unwrap();
    assert_eq!(show(Some(days_ago(40))), path, "the row still names it");
    assert!(!path.exists(), "and it does not come back");
    show(Some(days_ago(10)));
    let age = SystemTime::now().duration_since(dated(&path).unwrap()).unwrap();
    assert!(age > Duration::from_secs(9 * 24 * 3600), "one still in its days has the date it was shown: {age:?}");
}

/// Images from before their date moved on: the ones recent messages show stay.
#[test]
fn the_first_sweep_spares_what_a_recent_message_shows() {
    let _alone = alone();
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let folder = media::dir();
    std::fs::create_dir_all(&folder).unwrap();
    let old = || {
        let path = folder.join(format!("{:032x}.png", rand()));
        std::fs::write(&path, "x").unwrap();
        date_as(&path, days_ago(60));
        path
    };
    let (shown, forgotten, unnamed) = (old(), old(), old());
    let say = |pos: i64, path: &Path, days: u64| {
        let at = days_ago(days).duration_since(UNIX_EPOCH).unwrap().as_millis() as i64;
        let extra = json!({ "files": [{ "name": "a.png", "path": path }] }).to_string();
        desk.store
            .with(|conn| {
                conn.execute(
                    "INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?1, ?2, ?2, 'tool', '', ?3, ?4)",
                    params![me.id, pos, at, extra],
                )
            })
            .unwrap();
    };
    say(1, &forgotten, 45);
    say(2, &shown, 5);
    sweep(&desk.store).unwrap();
    assert_eq!([&shown, &forgotten, &unnamed].map(|path| path.exists()), [true, false, false]);
    assert!(SystemTime::now().duration_since(dated(&shown).unwrap()).unwrap() > Duration::from_secs(4 * 24 * 3600));
}

#[test]
fn a_name_taken_gets_the_next_number() {
    let desk = desk();
    let from = PathBuf::from(desk.write("source", b"x"));
    let folder = desk.theirs.join("into");
    let names: Vec<String> = ["a.tar.gz", "a.tar.gz", "README", "README", ".env", ".env"]
        .iter()
        .map(|name| leaf(&place(&desk.store, &from, &folder, name).unwrap().to_string_lossy()))
        .collect();
    assert_eq!(names, ["a.tar.gz", "a.tar-2.gz", "README", "README-2", ".env", ".env-2"]);
    assert_eq!(readable("5f0c7e0e-8f5e-4c3e-9a53-0d6a3c2b1f00.pdf", &AttachedFileKind::File), "file.pdf");
    assert_eq!(readable("Q3 plan.pdf", &AttachedFileKind::File), "Q3 plan.pdf");
}

/// A folder of the person's that holds what looks like Crew's.
#[cfg(unix)]
#[test]
fn the_sweep_follows_no_link() {
    let _alone = alone();
    let shot = format!("{}.png", uuid::Uuid::new_v4());
    for linked in [".crew/screenshots", ".crew", "screenshots", "Screenshots"] {
        let desk = desk();
        let photo = desk.write(&format!("photos/{shot}"), b"mine");
        let nested = desk.write(&format!("photos/screenshots/{shot}"), b"mine");
        let link = desk.root.join(linked);
        std::fs::create_dir_all(link.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(desk.theirs.join("photos"), &link).unwrap();
        for path in [&photo, &nested] {
            date_as(Path::new(path), days_ago(400));
        }
        sweep(&desk.store).unwrap();
        assert!(Path::new(&photo).exists() && Path::new(&nested).exists(), "through {linked}");
    }
    // A library moved elsewhere and linked back is not walked into for an expired copy either.
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let file = one(sent(&desk.store, &me, &[desk.write("report.md", b"hi")], false).unwrap());
    let moved = desk.theirs.join("moved");
    std::fs::rename(desk.library(), &moved).unwrap();
    std::os::unix::fs::symlink(&moved, desk.library()).unwrap();
    desk.age(31);
    assert_eq!(sweep(&desk.store).unwrap().files, 0);
    assert!(Path::new(&file.path).exists());
}

/// An old message names a copy by its path: what it opens is that copy or nothing, whatever came later.
#[test]
fn a_path_once_given_is_never_given_again() {
    let _alone = alone();
    let desk = desk();
    let (me, other) = (desk.session("terminal", "Design"), desk.session("terminal", "Other"));
    let paste = |session: &Session, body: &str| one(received(&desk.store, session, vec![pasted(body)])).path;
    let names = |paths: &[&String]| paths.iter().map(|path| leaf(path)).collect::<Vec<_>>();
    // Expired.
    let first = paste(&me, "one");
    keeping(&desk, &["f1"], false);
    desk.age(31);
    assert_eq!(sweep(&desk.store).unwrap().files, 1);
    let second = paste(&other, "two");
    // Deleted by the agent.
    desk.call(&other, json!({ "action": "delete", "file": second })).unwrap();
    let third = paste(&me, "three");
    // Removed by hand.
    std::fs::remove_file(&third).unwrap();
    let fourth = paste(&me, "three");
    assert_eq!(names(&[&first, &second, &third, &fourth]), ["image.png", "image-2.png", "image-3.png", "image-4.png"]);
    assert_eq!([&first, &second, &third, &fourth].map(|path| crate::files::exists(path)), [false, false, false, true]);
    // The record of the one removed by hand takes nothing with it, and what went is no longer the conversation's.
    desk.call(&me, json!({ "action": "keep", "file": fourth })).unwrap();
    keeping(&desk, &["f3"], false);
    desk.age(31);
    sweep(&desk.store).unwrap();
    assert!(crate::files::exists(&fourth));
    let listed = desk.call(&me, json!({ "action": "list" })).unwrap();
    assert_eq!(listed["files"].as_array().unwrap().len(), 1, "{listed}");
    for action in ["keep", "delete"] {
        assert!(desk.call(&me, json!({ "action": action, "file": first })).is_err());
    }
    // What a conversation sent once and lost, it can send again.
    let again = paste(&me, "one");
    assert_eq!(leaf(&again), "image-5.png");
}

/// A disk that reads two spellings as one name would open the new file for the old message.
#[test]
fn a_path_is_given_once_whatever_its_spelling() {
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let send = |name: &str, body: &[u8]| {
        let from = desk.theirs.join(uuid::Uuid::new_v4().to_string()).join(name);
        std::fs::create_dir_all(from.parent().unwrap()).unwrap();
        std::fs::write(&from, body).unwrap();
        one(sent(&desk.store, &me, &[from.to_string_lossy().into_owned()], false).unwrap()).path
    };
    for (was, now, given) in [
        ("Report.PDF", "report.pdf", "report-2.pdf"),
        ("DISEÑO.md", "diseño.md", "diseño-2.md"),
        ("caf\u{e9}.md", "cafe\u{301}.md", "cafe\u{301}-2.md"),
    ] {
        let first = send(was, b"one");
        desk.call(&me, json!({ "action": "delete", "file": first })).unwrap();
        assert_eq!(leaf(&send(now, b"two")), given);
        assert!(!crate::files::exists(&first), "{first}");
    }
}

/// Were two records to name one file all the same, neither takes it from the other.
#[test]
fn a_file_two_records_name_stays_while_one_does() {
    let desk = desk();
    let (me, other) = (desk.session("terminal", "Design"), desk.session("terminal", "Other"));
    let send = |session: &Session, name: &str| one(sent(&desk.store, session, &[desk.write(name, b"x")], false).unwrap()).path;
    let (mine, theirs) = (send(&me, "a.md"), send(&other, "b.md"));
    desk.store.with(|conn| conn.execute("UPDATE library_files SET path = ?1 WHERE path = ?2", [&theirs, &mine])).unwrap();
    desk.call(&me, json!({ "action": "delete", "file": theirs })).unwrap();
    assert!(Path::new(&theirs).exists());
    desk.call(&other, json!({ "action": "delete", "file": theirs })).unwrap();
    assert!(!Path::new(&theirs).exists());
}

/// With no folder of the workspace's here, the copies go beside the images: still one each.
#[test]
fn a_workspace_with_no_folder_gives_each_conversation_its_copy() {
    let desk = desk();
    let (me, other) = (desk.session("terminal", "Design"), desk.session("terminal", "Other"));
    desk.store.with(|conn| conn.execute("UPDATE workspaces SET path = ''", [])).unwrap();
    let report = desk.write("report.pdf", &rand().to_le_bytes());
    let send = |session: &Session| one(sent(&desk.store, session, std::slice::from_ref(&report), false).unwrap()).path;
    let (mine, theirs) = (send(&me), send(&other));
    assert_ne!(mine, theirs);
    desk.call(&me, json!({ "action": "delete", "file": mine })).unwrap();
    assert!(Path::new(&theirs).exists());
    assert_eq!(desk.rows().len(), 1);
}

/// What an agent edits in place is its own copy: not what the chat shows, nor what another conversation has.
#[test]
fn a_copy_edited_in_place_changes_no_other() {
    let desk = desk();
    let (me, other) = (desk.session("terminal", "Design"), desk.session("terminal", "Other"));
    let body = rand().to_string();
    let paste = pasted(&body);
    let mine = one(received(&desk.store, &me, vec![paste.clone()]));
    let theirs = one(received(&desk.store, &other, vec![paste.clone()]));
    assert_eq!(one(received(&desk.store, &me, vec![paste])).path, mine.path, "a retry is known");
    let again = one(received(&desk.store, &other, vec![mine.clone()]));
    let edit = |path: &str| {
        use std::io::Write as _;
        std::fs::OpenOptions::new().write(true).open(path).unwrap().write_all(b"edited").unwrap();
    };
    edit(&mine.path);
    for path in [&theirs.path, &again.path] {
        assert_eq!(std::fs::read_to_string(path).unwrap(), body);
    }
    use base64::Engine as _;
    let data = base64::engine::general_purpose::STANDARD.encode(rand().to_string());
    let shown = media::save("image/png", &data, None).unwrap();
    let attached = one(received(&desk.store, &me, vec![shown.clone()]));
    let before = std::fs::read(&shown.path).unwrap();
    edit(&attached.path);
    assert_eq!(std::fs::read(&shown.path).unwrap(), before);
}

#[test]
fn files_alike_under_two_names_are_two_files() {
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let paths = [desk.write("en.json", b"{}"), desk.write("es.json", b"{}")];
    let names = |files: Vec<AttachedFile>| files.iter().map(|file| leaf(&file.path)).collect::<Vec<_>>();
    assert_eq!(names(sent(&desk.store, &me, &paths, false).unwrap()), ["en.json", "es.json"]);
    let up = |name| crate::mailbox::file_at(&crate::files::write_temp("json", "W10=", Some(name)).unwrap());
    assert_eq!(names(received(&desk.store, &me, vec![up("en2.json"), up("es2.json")])), ["en2.json", "es2.json"]);
    // Numbered here because its name was taken, and known again by the name it came with.
    let changed = |name| crate::mailbox::file_at(&crate::files::write_temp("json", "WzFd", Some(name)).unwrap());
    for _ in 0..2 {
        assert_eq!(names(received(&desk.store, &me, vec![changed("en2.json")])), ["en2-2.json"]);
    }
}

/// What Crew holds of any workspace expires, so a message that brings it gets a copy of its own.
#[test]
fn a_file_from_any_library_or_screenshots_is_copied() {
    let (far, desk) = (desk(), desk());
    let me = desk.session("terminal", "Design");
    for (n, root) in [&desk.root, &far.root].into_iter().enumerate() {
        for folder in ["library", "screenshots"] {
            let folder = crate::placement::own_dir(root, folder);
            std::fs::create_dir_all(&folder).unwrap();
            let name = format!("{}-{n}.txt", leaf(&folder.to_string_lossy()));
            std::fs::write(folder.join(&name), &name).unwrap();
            let path = folder.join(&name).to_string_lossy().into_owned();
            let got = one(received(&desk.store, &me, vec![crate::mailbox::file_at(&path)]));
            assert_ne!(got.path, path, "{path}");
            assert!(Path::new(&got.path).starts_with(desk.library()));
        }
    }
    assert!(desk.rows().iter().all(|row| row.copy));
}

/// Too big to read whole on its way: a retry is told by name, size and date.
#[test]
fn a_big_upload_sent_again_is_known() {
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let upload = pasted("");
    let big = std::fs::OpenOptions::new().write(true).open(&upload.path).unwrap();
    big.set_len(media::MAX_SENT_BYTES + 1).unwrap();
    date_as(Path::new(&upload.path), days_ago(1));
    let first = one(received(&desk.store, &me, vec![upload.clone()]));
    assert_eq!(one(received(&desk.store, &me, vec![upload.clone()])).path, first.path);
    date_as(Path::new(&first.path), SystemTime::now());
    assert_ne!(one(received(&desk.store, &me, vec![upload])).path, first.path, "edited since");
}

/// Where the disk cannot clone, the copy still has its original's date and its own bytes.
#[test]
fn a_plain_copy_is_dated_as_its_original() {
    let desk = desk();
    let from = desk.write("a.txt", b"a");
    date_as(Path::new(&from), days_ago(3));
    let to = desk.theirs.join("b.txt");
    or_copy(Err(std::io::ErrorKind::Unsupported.into()), Path::new(&from), &to).unwrap();
    assert_eq!(std::fs::read(&to).unwrap(), b"a");
    assert_eq!(dated(&to), dated(Path::new(&from)));
    assert!(!one_file(&to, Path::new(&from)));
}

/// Pastes are all called `image.png`: the next one is found in one look, whatever came before.
#[test]
fn a_name_used_thousands_of_times_is_placed_at_once() {
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let first = one(received(&desk.store, &me, vec![pasted("first")])).path;
    let home = desk.library();
    let fill = |numbers: std::ops::RangeInclusive<u32>| {
        desk.store
            .with_tx(|conn| {
                for n in numbers {
                    let path = home.join(format!("image-{n}.png")).to_string_lossy().into_owned();
                    conn.execute(
                        "INSERT INTO library_files (workspace_id, session_id, agent, direction, name, path, copy, kind, size, sent_at, gone, given)
                         VALUES (?1, ?2, 'Design', 'user', 'image.png', ?3, 1, 'image', 1, 1, 1, ?4)",
                        params![desk.workspace, me.id, path, spelled(&path)],
                    )
                    .map_err(|e| e.to_string())?;
                }
                Ok(())
            })
            .unwrap()
    };
    fill(2..=5000);
    let started = std::time::Instant::now();
    let next = one(received(&desk.store, &me, vec![pasted("next")])).path;
    println!("placed after 5000 in {:?}", started.elapsed());
    assert_eq!([leaf(&first), leaf(&next)], ["image.png", "image-5001.png"]);
    let plan: String =
        desk.store.with(|conn| conn.query_row(&format!("EXPLAIN QUERY PLAN {GIVEN}"), ["a", "b"], |row| row.get(3))).unwrap();
    assert!(plan.contains("library_files_given_idx"), "{plan}");
}

/// A database that ran 71 before the column was there has its copies' paths too.
#[test]
fn a_library_from_before_keeps_the_paths_it_gave() {
    let desk = desk();
    let me = desk.session("terminal", "Design");
    let file = one(sent(&desk.store, &me, &[desk.write("Notes.md", b"one")], false).unwrap());
    desk.store
        .with(|conn| {
            conn.execute_batch(
                "DROP INDEX library_files_given_idx;
                 ALTER TABLE library_files DROP COLUMN given;
                 ALTER TABLE library_files DROP COLUMN gone;",
            )?;
            migrate_v73(conn)?;
            migrate_v73(conn)
        })
        .unwrap();
    assert_eq!(desk.rows().len(), 1);
    std::fs::remove_file(&file.path).unwrap();
    let next = one(sent(&desk.store, &me, &[desk.write("notes.md", b"two")], false).unwrap());
    assert_eq!(leaf(&next.path), "notes-2.md");
}

#[test]
fn the_window_is_told_what_was_given_and_what_was_made_the_last_first() {
    let desk = desk();
    let me = desk.session("bot", "Shop");
    received(&desk.store, &me, vec![pasted("first")]);
    let list = desk.write("prices.csv", b"cup,18");
    sent(&desk.store, &me, &[list], false).unwrap();
    // Somebody else's are not told.
    received(&desk.store, &desk.session("terminal", "Other"), vec![pasted("theirs")]);

    let shown = shown(&desk.store, &me.id).unwrap();
    assert_eq!(shown.iter().map(|file| file.given).collect::<Vec<_>>(), [false, true]);
    assert_eq!((shown[0].name.as_str(), shown[0].size, shown[0].id.as_str()), ("prices.csv", 6, "f2"));
    assert!(shown[0].sent_at >= shown[1].sent_at);
}

fn all(store: &Store, ask: LibraryAsk) -> WorkspaceLibrary {
    workspace(store, &ask).unwrap()
}

fn of(session: &Session) -> LibraryAsk {
    LibraryAsk { workspace_id: session.workspace_id.clone(), ..Default::default() }
}

fn names(library: &WorkspaceLibrary) -> Vec<&str> {
    library.files.iter().map(|file| file.name.as_str()).collect()
}

#[test]
fn a_workspaces_library_has_every_conversations_files_by_pages() {
    let desk = desk();
    let ana = desk.session("bot", "Ána");
    let chat = desk.session("terminal", "Kitchen");
    received(&desk.store, &chat, vec![pasted("plan")]);
    sent(&desk.store, &ana, &[desk.write("quote.pdf", b"q")], false).unwrap();
    let guests = desk.write("guests.csv", b"g");
    sent(&desk.store, &chat, std::slice::from_ref(&guests), false).unwrap();

    let first = all(&desk.store, LibraryAsk { limit: Some(2), ..of(&ana) });
    assert_eq!(names(&first), ["guests.csv", "quote.pdf"]);
    assert_eq!(first.types, ["csv", "pdf", "png"]);
    assert_eq!(
        first.sources.iter().map(|s| (s.name.as_str(), s.bot)).collect::<Vec<_>>(),
        [("Kitchen", false), ("Ána", true), ("You", false)]
    );
    assert_eq!(first.files[1].from, ana.id);
    assert_eq!(first.files[0].session_id.as_deref(), Some(chat.id.as_str()));
    let second = all(&desk.store, LibraryAsk { limit: Some(2), before: first.next.clone(), ..of(&ana) });
    assert_eq!(second.files.len(), 1);
    assert!(second.files[0].given && second.next.is_none());

    // By who, with no case or accent, and by name.
    assert_eq!(names(&all(&desk.store, LibraryAsk { query: Some("ana".into()), ..of(&ana) })), ["quote.pdf"]);
    assert_eq!(names(&all(&desk.store, LibraryAsk { query: Some("GUEST".into()), ..of(&ana) })), ["guests.csv"]);
    assert_eq!(names(&all(&desk.store, LibraryAsk { only: Some(vec!["pdf".into()]), ..of(&ana) })), ["quote.pdf"]);
    assert_eq!(all(&desk.store, LibraryAsk { except: Some(vec!["pdf".into()]), ..of(&ana) }).files.len(), 2);
    assert_eq!(names(&all(&desk.store, LibraryAsk { from: Some(chat.id.clone()), ..of(&ana) })), ["guests.csv"]);
    assert_eq!(all(&desk.store, LibraryAsk { from: Some("you".into()), ..of(&ana) }).files.len(), 1);

    // One that is not on the disk any more says so.
    assert!(!first.files[0].missing);
    std::fs::remove_file(&first.files[0].path).unwrap();
    assert!(all(&desk.store, of(&ana)).files[0].missing);
}

#[test]
fn a_file_is_found_in_the_message_it_came_in() {
    let desk = desk();
    let me = desk.session("terminal", "Chat");
    let file = one(sent(&desk.store, &me, &[desk.write("a \"b\".md", b"x")], false).unwrap());
    let id = all(&desk.store, of(&me)).files[0].id.clone();
    assert_eq!(place_of(&desk.store, &id).unwrap(), None);
    let extra = json!({ "files": [file] }).to_string();
    desk.store
        .with(|conn| conn.execute("INSERT INTO messages (session_id, pos, id, role, text, at, extra_json) VALUES (?1, 3, 'm', 'assistant', '', 0, ?2)", params![me.id, extra]))
        .unwrap();
    assert_eq!(place_of(&desk.store, &id).unwrap(), Some(3));
}

#[test]
fn a_full_workspace_answers_its_first_page_fast() {
    let desk = desk();
    let me = desk.session("terminal", "Chat");
    desk.store
        .with_tx(|conn| {
            let fail = |e: rusqlite::Error| e.to_string();
            for n in 0..500 {
                conn.execute(
                    "INSERT INTO sessions (id, workspace_id, kind, name, provider, model, description, created_at, updated_at)
                     VALUES (?1, ?2, 'terminal', ?3, 'claude', '', '', 0, 0)",
                    params![format!("s{n}"), me.workspace_id, format!("Chat {n}")],
                )
                .map_err(fail)?;
            }
            let mut add = conn
                .prepare(
                    "INSERT INTO library_files (workspace_id, session_id, agent, direction, name, path, copy, kind, size, sent_at)
                     VALUES (?1, ?2, 'x', 'agent', ?3, ?4, 1, 'file', 1, ?5)",
                )
                .map_err(fail)?;
            for n in 0..20_000i64 {
                add.execute(params![
                    me.workspace_id,
                    format!("s{}", n % 500),
                    format!("quote {n}.pdf"),
                    format!("/nowhere/{n}.pdf"),
                    n
                ])
                .map_err(fail)?;
            }
            Ok::<_, String>(())
        })
        .unwrap();
    let mut took = Vec::new();
    let mut searched = Vec::new();
    for _ in 0..5 {
        let at = std::time::Instant::now();
        let page = all(&desk.store, of(&me));
        took.push(at.elapsed());
        assert_eq!((page.files.len(), page.sources.len()), (90, 500));
        let at = std::time::Instant::now();
        all(&desk.store, LibraryAsk { query: Some("nothing like it".into()), ..of(&me) });
        searched.push(at.elapsed());
    }
    took.sort();
    searched.sort();
    println!("first page of 20,000: {:?}; a search that finds nothing: {:?}", took[2], searched[2]);
    let most = if cfg!(debug_assertions) { 500 } else { 50 };
    assert!(took[2] < Duration::from_millis(most), "{:?}", took[2]);
}
