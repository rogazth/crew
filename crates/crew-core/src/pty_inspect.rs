//! What runs in a terminal, asked of the OS: no `ps`, no shell. A terminal's child leads its own session, so
//! everything the shell started is in it.

/// What a terminal's shell is at.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct AtWork {
    /// The program that has the terminal; `None` while the shell itself waits.
    pub program: Option<String>,
    /// The shell's folder.
    pub folder: Option<String>,
    /// Anything but the shell runs in it: in the front, in the background or stopped.
    pub busy: bool,
}

struct Proc {
    pid: u32,
    ppid: u32,
    group: u32,
    session: u32,
    /// The group that has this process's terminal.
    foreground: u32,
    name: String,
}

const SHELLS: &[&str] = &["sh", "bash", "zsh", "fish", "dash", "ksh", "csh", "tcsh", "nu", "xonsh", "elvish", "pwsh"];

/// Every process there is, read once for however many terminals are asked about.
pub struct Processes(Vec<Proc>);

impl Processes {
    pub fn read() -> Self {
        Self(processes())
    }

    /// What the terminal whose child is `shell` is at.
    pub fn at_work(&self, shell: u32) -> AtWork {
        let Some(own) = self.0.iter().find(|proc| proc.pid == shell) else { return AtWork::default() };
        // Of several the shell joined by pipes, the last of its own children shows; else the last of the group.
        let front = |mine: bool| {
            self.0.iter().filter(|proc| proc.group == own.foreground && (!mine || proc.ppid == shell)).max_by_key(|proc| proc.pid)
        };
        let program = if own.foreground == shell || own.foreground == 0 {
            Some(bare(&own.name)).filter(|name| !SHELLS.contains(&name.as_str()))
        } else {
            front(true).or_else(|| front(false)).map(|proc| bare(&proc.name))
        };
        let others = self.0.iter().any(|proc| proc.session == shell && proc.pid != shell);
        let busy = program.is_some() || others || own.foreground != shell && own.foreground != 0;
        AtWork { program, folder: folder_of(shell), busy }
    }
}

/// A login shell is `-zsh`.
fn bare(name: &str) -> String {
    name.trim_start_matches('-').to_string()
}

#[cfg(target_os = "linux")]
fn processes() -> Vec<Proc> {
    let Ok(entries) = std::fs::read_dir("/proc") else { return Vec::new() };
    entries
        .filter_map(|entry| {
            let pid: u32 = entry.ok()?.file_name().to_str()?.parse().ok()?;
            parse_stat(pid, &std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?)
        })
        .collect()
}

/// `pid (name) state ppid pgrp session tty tpgid …`; the name may hold spaces and parentheses.
#[cfg(target_os = "linux")]
fn parse_stat(pid: u32, stat: &str) -> Option<Proc> {
    let (open, close) = (stat.find('(')?, stat.rfind(')')?);
    let mut fields = stat[close + 1..].split_whitespace().skip(1);
    let mut next = || fields.next()?.parse::<i64>().ok();
    let (ppid, group, session, _terminal, foreground) = (next()?, next()?, next()?, next()?, next()?);
    Some(Proc {
        pid,
        ppid: ppid as u32,
        group: group as u32,
        session: session as u32,
        foreground: u32::try_from(foreground).unwrap_or(0),
        name: stat[open + 1..close].to_string(),
    })
}

#[cfg(target_os = "linux")]
fn folder_of(pid: u32) -> Option<String> {
    let folder = std::fs::read_link(format!("/proc/{pid}/cwd")).ok()?.to_string_lossy().into_owned();
    // A folder deleted under the shell is nowhere to start another.
    (!folder.ends_with(" (deleted)")).then_some(folder)
}

#[cfg(target_os = "macos")]
fn processes() -> Vec<Proc> {
    let text = |chars: &[libc::c_char]| {
        let bytes: Vec<u8> = chars.iter().take_while(|c| **c != 0).map(|c| *c as u8).collect();
        String::from_utf8_lossy(&bytes).into_owned()
    };
    // Both calls count processes, not bytes; the second is given the buffer's size in bytes.
    let count = unsafe { libc::proc_listallpids(std::ptr::null_mut(), 0) };
    let mut pids = vec![0 as libc::pid_t; count.max(0) as usize + 64];
    let bytes = (pids.len() * std::mem::size_of::<libc::pid_t>()) as libc::c_int;
    let got = unsafe { libc::proc_listallpids(pids.as_mut_ptr().cast(), bytes) };
    pids.truncate(got.max(0) as usize);
    pids.into_iter()
        .filter_map(|pid| {
            let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
            let size = std::mem::size_of::<libc::proc_bsdinfo>() as libc::c_int;
            let read = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDTBSDINFO, 0, std::ptr::addr_of_mut!(info).cast(), size) };
            if read != size {
                return None;
            }
            let session = unsafe { libc::getsid(pid) };
            let name = text(&info.pbi_name);
            Some(Proc {
                pid: info.pbi_pid,
                ppid: info.pbi_ppid,
                group: info.pbi_pgid,
                session: u32::try_from(session).unwrap_or(0),
                foreground: info.e_tpgid,
                name: if name.is_empty() { text(&info.pbi_comm) } else { name },
            })
        })
        .collect()
}

#[cfg(target_os = "macos")]
fn folder_of(pid: u32) -> Option<String> {
    let mut info: libc::proc_vnodepathinfo = unsafe { std::mem::zeroed() };
    let size = std::mem::size_of::<libc::proc_vnodepathinfo>() as libc::c_int;
    let read = unsafe {
        libc::proc_pidinfo(pid as libc::c_int, libc::PROC_PIDVNODEPATHINFO, 0, std::ptr::addr_of_mut!(info).cast(), size)
    };
    if read != size {
        return None;
    }
    // `libc` splits the path's array in pieces.
    let bytes: Vec<u8> = info.pvi_cdir.vip_path.iter().flatten().take_while(|c| **c != 0).map(|c| *c as u8).collect();
    (!bytes.is_empty()).then(|| String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn processes() -> Vec<Proc> {
    Vec::new()
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn folder_of(_pid: u32) -> Option<String> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn proc(pid: u32, ppid: u32, group: u32, foreground: u32, name: &str) -> Proc {
        Proc { pid, ppid, group, session: 10, foreground, name: name.into() }
    }

    #[test]
    fn the_program_in_front_is_the_shells_last_child_of_its_group() {
        let pipe = Processes(vec![
            proc(10, 1, 10, 20, "-zsh"),
            proc(20, 10, 20, 20, "cat"),
            proc(21, 10, 20, 20, "less"),
            proc(22, 21, 20, 20, "helper"),
        ]);
        assert_eq!(pipe.at_work(10).program.as_deref(), Some("less"));
        let idle = Processes(vec![proc(10, 1, 10, 10, "-zsh")]).at_work(10);
        assert_eq!((idle.program, idle.busy), (None, false));
        // A job in the background: nothing in front, and it is not free to close.
        let behind = Processes(vec![proc(10, 1, 10, 10, "bash"), proc(30, 10, 30, 10, "sleep")]).at_work(10);
        assert_eq!((behind.program, behind.busy), (None, true));
        // Started without a shell, the program is the terminal's own.
        assert_eq!(Processes(vec![proc(10, 1, 10, 10, "claude")]).at_work(10).program.as_deref(), Some("claude"));
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_name_with_parentheses_is_read_whole() {
        let proc = parse_stat(7, "7 (a) b (c)) S 1 7 7 34816 9 4194304 1 2").expect("stat");
        assert_eq!((proc.name.as_str(), proc.ppid, proc.group, proc.session, proc.foreground), ("a) b (c)", 1, 7, 7, 9));
    }
}
