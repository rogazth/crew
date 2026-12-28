//! With a `tailscale` of cardboard, that keeps what it is told in files:
//! never the one of the machine the tests run on.

use std::fs;
use std::net::TcpListener;
use std::path::PathBuf;

use crew_protocol::PhoneAsk;

use super::*;
use crate::{fakes, test_dir};

/// Says what the real one does (its 1.106), and to the same outputs. The window's specs have it too.
const TAILSCALE: &str = include_str!("tailscale-fake.sh");

const LINK: &str = "https://login.tailscale.com/f/serve?node=n1";

struct Rig {
    dir: PathBuf,
    phone: Phone,
    page: u16,
    /// What answers where the page is served.
    _page: Option<TcpListener>,
}

impl Drop for Rig {
    fn drop(&mut self) {
        self.phone.now().finish();
    }
}

impl Rig {
    /// One signed in, with HTTPS on, whose owner may change it.
    fn new() -> Self {
        let page = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = page.local_addr().unwrap().port();
        let dir = test_dir::short();
        fs::create_dir(dir.join("web")).unwrap();
        fakes::install(&dir, "tailscale", TAILSCALE);
        let phone = Phone::with(Tailscale::only_in(dir.clone()), port);
        let rig = Self { dir, phone, page: port, _page: Some(page) };
        rig.put("state", "Running");
        rig.put("https", "");
        rig.put("operator", "");
        rig
    }

    fn at(&self, name: &str) -> PathBuf {
        self.dir.join(name)
    }

    fn put(&self, name: &str, text: &str) {
        fs::write(self.at(name), text).unwrap();
    }

    fn lose(&self, name: &str) {
        fs::remove_file(self.at(name)).unwrap();
    }

    fn calls(&self, of: &str) -> usize {
        fs::read_to_string(self.at("calls")).unwrap_or_default().lines().filter(|call| call.starts_with(of)).count()
    }

    fn ours(&self) -> String {
        format!("http://127.0.0.1:{}", self.page)
    }

    fn on_port(&self, port: u16) -> Option<String> {
        fs::read_to_string(self.at(&format!("web/{port}"))).ok().map(|text| text.trim().to_string())
    }

    /// What it says once it is so, with nothing asked of it meanwhile.
    fn until(&self, what: &str, is: impl Fn(&PhoneStatus) -> bool) -> PhoneStatus {
        let until = Instant::now() + Duration::from_secs(10);
        loop {
            let said = self.phone.now().said.clone();
            if is(&said) {
                return said;
            }
            assert!(Instant::now() < until, "{what}: {said:?}");
            thread::sleep(Duration::from_millis(10));
        }
    }

    fn until_ready(&self) -> PhoneStatus {
        self.until("ready", |said| said.ready)
    }
}

#[test]
fn it_is_given_to_the_tailnet_and_taken_back() {
    let rig = Rig::new();
    let said = rig.phone.status();
    assert!(!said.on && !said.ready && said.needs.is_none(), "{said:?}");

    let said = rig.phone.on();
    assert!(said.on && said.ready && !said.busy, "{said:?}");
    assert_eq!(said.address.as_deref(), Some("https://box.tail1.ts.net"));
    assert_eq!(said.account.as_deref(), Some("ana@example.com"));
    assert_eq!(rig.on_port(443), Some(rig.ours()));
    assert_eq!(rig.phone.status(), said);
    // Turned on again, it was already.
    assert_eq!(rig.phone.on(), said);
    assert_eq!(rig.calls("serve --bg"), 1);

    let said = rig.phone.off();
    assert!(!said.on && !said.ready && !said.busy, "{said:?}");
    assert_eq!(rig.on_port(443), None);
}

#[test]
fn what_changes_is_told_once() {
    let rig = Rig::new();
    let told = Arc::new(Mutex::new(Vec::new()));
    let telling = told.clone();
    rig.phone.set_listener(move |said| telling.lock().unwrap().push(said.clone()));
    rig.phone.on();
    // The answer is there an instant before it is told.
    thread::sleep(Duration::from_millis(200));
    let told = told.lock().unwrap();
    assert!(told.first().unwrap().busy && told.last().unwrap().ready, "{told:?}");
    assert!(told.windows(2).all(|two| two[0] != two[1]), "{told:?}");
}

#[test]
fn a_port_that_opens_something_else_is_left_alone() {
    let rig = Rig::new();
    rig.put("web/443", "http://127.0.0.1:3000");
    let said = rig.phone.on();
    assert_eq!(said.address.as_deref(), Some("https://box.tail1.ts.net:8443"));
    rig.phone.off();
    assert_eq!(rig.on_port(8443), None);
    assert_eq!(rig.on_port(443).as_deref(), Some("http://127.0.0.1:3000"));
}

#[test]
fn with_every_port_taken_it_says_by_what_and_goes_on_once_one_is_free() {
    let rig = Rig::new();
    for port in PORTS {
        rig.put(&format!("web/{port}"), "http://127.0.0.1:3000");
    }
    let said = rig.phone.on();
    assert_eq!(said.needs, Some(PhoneNeed::Taken { by: "http://127.0.0.1:3000".into() }));
    assert!(said.on && !said.busy);
    assert_eq!(rig.calls("serve --bg"), 0);
    rig.lose("web/8443");
    assert_eq!(rig.until_ready().address.as_deref(), Some("https://box.tail1.ts.net:8443"));
}

#[test]
fn https_is_turned_on_in_the_browser_and_it_goes_on_by_itself() {
    for leaves in [false, true] {
        let rig = Rig::new();
        rig.lose("https");
        if leaves {
            rig.put("leaves", "");
        }
        let said = rig.phone.on();
        assert_eq!(said.needs, Some(PhoneNeed::Https { url: Some(LINK.into()), admin: false }), "leaves: {leaves}");
        thread::sleep(AGAIN * 6);
        assert_eq!(rig.calls("serve --bg"), 1, "asked again; leaves: {leaves}");
        rig.put("https", "");
        rig.until_ready();
    }
}

#[test]
fn an_admin_turns_https_on_for_who_is_not_one() {
    let rig = Rig::new();
    rig.lose("https");
    rig.put("member", "");
    assert_eq!(rig.phone.on().needs, Some(PhoneNeed::Https { url: Some(LINK.into()), admin: true }));
    rig.put("https", "");
    rig.until_ready();
}

#[test]
fn it_is_ready_once_its_address_opens() {
    let rig = Rig::new();
    rig.lose("https");
    rig.put("no-certificate", "");
    rig.phone.on();
    rig.put("https", "");
    let said = rig.until("getting its certificate", |said| said.busy && said.needs.is_none());
    assert!(said.on && !said.ready, "{said:?}");
    rig.lose("no-certificate");
    assert_eq!(rig.until_ready().problem, None);
}

#[test]
fn an_address_that_never_opens_is_said_and_can_be_tried_again() {
    let rig = Rig::new();
    rig.put("no-certificate", "");
    let said = rig.phone.on();
    assert!(said.problem.as_deref().is_some_and(|problem| problem.contains("certificate")), "{said:?}");
    assert!(!said.on && !said.ready && !said.busy, "{said:?}");
    rig.lose("no-certificate");
    assert!(rig.phone.on().ready);
    assert_eq!(rig.calls("serve --bg"), 1);
}

#[test]
fn the_owner_is_let_change_it_only_once_they_press() {
    let rig = Rig::new();
    rig.lose("operator");
    fakes::install(&rig.dir, "sudo", "#!/bin/sh\nshift\nexec \"$@\"\n");
    let said = rig.phone.on();
    let Some(PhoneNeed::Permission { user, ask, command }) = said.needs else { panic!("{said:?}") };
    assert_eq!((ask, command), (PhoneAsk::Now, format!("sudo tailscale set --operator={user}")));
    thread::sleep(AGAIN * 4);
    assert_eq!(rig.calls("set"), 0);

    assert!(rig.phone.allow().on);
    assert_eq!(rig.calls(&format!("set --operator={user}")), 1);
    rig.until_ready();
}

#[test]
fn on_a_desktop_the_system_asks_for_the_password() {
    let rig = Rig::new();
    rig.lose("operator");
    fakes::install(&rig.dir, "sudo", "#!/bin/sh\necho 'sudo: a password is required' >&2\nexit 1\n");
    fakes::install(&rig.dir, "loginctl", "#!/bin/sh\n[ \"$1\" = show-user ] && echo 2 || echo wayland\n");
    fakes::install(
        &rig.dir,
        "pkexec",
        "#!/bin/sh\necho 'Error executing command as another user: Request dismissed' >&2\nexit 126\n",
    );
    let said = rig.phone.on();
    assert!(matches!(said.needs, Some(PhoneNeed::Permission { ask: PhoneAsk::Dialog, .. })), "{said:?}");

    // Closed with nothing given: it says so, and can be asked again.
    let said = rig.phone.allow();
    assert!(said.problem.as_deref().is_some_and(|problem| problem.contains("dismissed")) && !said.busy, "{said:?}");
    thread::sleep(AGAIN * 4);
    assert_eq!(rig.phone.status().problem, said.problem);

    fakes::install(&rig.dir, "pkexec", "#!/bin/sh\nexec \"$@\"\n");
    rig.phone.allow();
    assert_eq!(rig.until_ready().problem, None);
}

#[test]
fn with_no_screen_and_a_password_there_is_only_the_command() {
    let rig = Rig::new();
    rig.lose("operator");
    let said = rig.phone.on();
    assert!(matches!(said.needs, Some(PhoneNeed::Permission { ask: PhoneAsk::Terminal, .. })), "{said:?}");
    // Run by hand, it is seen.
    rig.put("operator", "");
    rig.until_ready();
}

#[test]
fn signed_out_it_signs_in_once_asked_to() {
    let rig = Rig::new();
    rig.put("state", "NeedsLogin");
    let said = rig.phone.on();
    assert_eq!(said.needs, Some(PhoneNeed::SignIn { url: None }));
    assert_eq!(rig.calls("up"), 0);

    let said = rig.phone.connect();
    assert_eq!(said.needs, Some(PhoneNeed::SignIn { url: Some("https://login.tailscale.com/a/1".into()) }));
    rig.put("signed", "");
    rig.until_ready();
    assert_eq!(rig.calls("up"), 1);
}

#[test]
fn turned_off_it_is_connected_once_asked_to() {
    let rig = Rig::new();
    rig.put("state", "Stopped");
    assert_eq!(rig.phone.on().needs, Some(PhoneNeed::Connect));
    rig.phone.connect();
    rig.until_ready();
}

#[test]
fn it_waits_for_tailscale_to_be_there() {
    let rig = Rig::new();
    fs::rename(rig.at("tailscale"), rig.at("elsewhere")).unwrap();
    assert_eq!(rig.phone.on().needs, Some(PhoneNeed::Install));
    rig.put("silent", "");
    fs::rename(rig.at("elsewhere"), rig.at("tailscale")).unwrap();
    rig.until("not answering", |said| said.needs == Some(PhoneNeed::Start));
    rig.lose("silent");
    rig.until_ready();
}

#[test]
fn nothing_is_given_out_while_there_is_no_page() {
    let mut rig = Rig::new();
    rig._page = None;
    assert_eq!(rig.phone.on().needs, Some(PhoneNeed::Page));
    assert_eq!(rig.calls("serve --bg"), 0);
    rig._page = Some(TcpListener::bind(("127.0.0.1", rig.page)).unwrap());
    rig.until_ready();
    // Gone once it was given: it is still on, and can't be opened.
    rig._page = None;
    let said = rig.phone.status();
    assert!(said.on && !said.ready && said.needs == Some(PhoneNeed::Page), "{said:?}");
}

#[test]
fn turned_off_while_it_waits_it_stops() {
    let rig = Rig::new();
    rig.lose("https");
    rig.phone.on();
    let said = rig.phone.off();
    assert!(!said.on && said.needs.is_none(), "{said:?}");
    rig.put("https", "");
    thread::sleep(AGAIN * 6);
    assert_eq!(rig.on_port(443), None);
}

#[test]
fn what_serve_has_is_read_as_it_says_it() {
    let read = |json: &str| serde_json::from_str::<Option<crate::tailscale::cli::Served>>(json).unwrap().unwrap_or_default();
    let name = "box.tail1.ts.net";
    assert_eq!(read("null").taken_by(name, 443), None);
    assert_eq!(read(r#"{"TCP": {"443": {"TCPForward": "localhost:22"}}}"#).taken_by(name, 443).as_deref(), Some("localhost:22"));
    assert_eq!(read(r#"{"AllowFunnel": {"box.tail1.ts.net:443": true}}"#).taken_by(name, 443).as_deref(), Some("Funnel"));
    let web = r#"{"Web": {"box.tail1.ts.net:443": {"Handlers": {"/": {"Path": "/srv"}}}}}"#;
    assert_eq!(read(web).taken_by(name, 443).as_deref(), Some("/srv"));
    assert_eq!(read(&format!(r#"{{"Foreground": {{"s1": {web}}}}}"#)).taken_by(name, 443).as_deref(), Some("/srv"));
    // Only another path of it: its root is free, and no one's is lost.
    let path = r#"{"TCP": {"443": {"HTTPS": true}}, "Web": {"box.tail1.ts.net:443": {"Handlers": {"/x": {"Path": "/srv"}}}}}"#;
    assert_eq!((read(path).taken_by(name, 443), read(path).ours(name, 1460)), (None, None));
}
