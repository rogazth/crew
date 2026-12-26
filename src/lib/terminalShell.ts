import { client } from "./client";
import { onConnected } from "./client/registry";
import type { PtyInfo } from "./protocol";
import { wire, type Place } from "./terminalWire";

/** An OSC of ours, which a shell of ours says its process with, before anything else. */
export const PID_OSC = 7331;

/** The person's own shell, as crewd starts it, that says first which process it is. `exec` keeps that one. */
const SHELL = `printf '\\033]${PID_OSC};%s\\007' "$$"
s="\${SHELL:-/bin/zsh}"
case "\${s##*/}" in zsh|bash|sh|fish) exec "$s" -l ;; *) exec "$s" ;; esac`;

/**
 * What to start in a folder. One that is not there is left to crewd (no command): it makes the workspace's own again, or says it can't be
 * found, where any other command would start at home with nobody told.
 */
export async function shellIn(folder: string, envId: string): Promise<string[]> {
  const there = await client.request<boolean>("path_exists", { path: folder }, envId).catch(() => false);
  return there ? ["/bin/sh", "-c", SHELL] : [];
}

/** What a terminal's shell is at: the program it waits for, if any, and the folder it is in. `busy`: anything but the shell runs in it, seen or not. */
export type AtWork = PtyInfo;

/**
 * The program that has the terminal, by its group: of several the shell joined, the last, which is the one that shows. And the shell's folder.
 * The marks are for what may come around it; it then waits to be
 * ended, since what a process printed goes with it.
 */
const LOOK = `p=$1
g=$(ps -o tpgid= -p "$p" | tr -d ' ')
if [ -n "$g" ] && [ "$g" != "$p" ]; then
  n=$(ps -axo pgid=,ppid=,comm= | awk -v g="$g" -v p="$p" '$1 == g { own = $2 == p; sub(/^ *[0-9]+ +[0-9]+ +/, ""); any = $0; if (own) n = $0 } END { print n == "" ? any : n }')
  [ -n "$n" ] || n=" "
else
  n=$(ps -o comm= -p "$p" | sed 's/^-//; s/.*\\///')
  case "$n" in sh|bash|zsh|fish|dash|ksh|csh|tcsh|nu|xonsh|elvish|pwsh) n= ;; esac
fi
d=$(readlink "/proc/$p/cwd" 2>/dev/null || lsof -a -p "$p" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')
printf '<<%s\\n%s>>' "$n" "$d"
read -r _`;

/** How long a machine has to say it: some links take most of a second each way. */
const PATIENCE = 5000;

/** The machines whose crewd is from before it could say it. */
const older = new Set<string>();
onConnected((envId) => older.delete(envId));

/** Asks a shell's machine what it is at. Rejects when it can't be known: the machine is away, or slow. `pid`: the shell's, which an older crewd needs. */
export async function lookAt(place: Place, pid: number | null): Promise<AtWork> {
  if (!older.has(place.envId)) {
    let late: ReturnType<typeof setTimeout>;
    const patience = new Promise<never>((_, reject) => (late = setTimeout(() => reject(new Error("No answer in time")), PATIENCE)));
    try {
      return await Promise.race([client.request<PtyInfo>("pty_info", { id: place.id }, place.envId), patience]);
    } catch (failure) {
      if (!(failure instanceof Error && failure.message.startsWith("Unknown method"))) throw failure;
      older.add(place.envId);
    } finally {
      clearTimeout(late!);
    }
  }
  if (pid === null) throw new Error("Its process is not known");
  return lookWithPs(place, pid);
}

function lookWithPs({ envId, route }: Place, pid: number): Promise<AtWork> {
  let said = "";
  const text = new TextDecoder();
  return new Promise<AtWork>((resolve, reject) => {
    const asked = wire(
      { id: `look:${crypto.randomUUID()}`, envId, route },
      {
        from: () => (said = ""),
        bytes: (bytes) => {
          said += text.decode(bytes, { stream: true });
          const found = /<<(.*)\r?\n(.*)>>/.exec(said);
          if (!found) return;
          const program = found[1]!.replace(/\r$/, "").split("/").at(-1) || null;
          done(() => resolve({ program, folder: found[2] || null, busy: program !== null }));
        },
        lost: () => done(() => reject(new Error("It ended before it said"))),
      },
    );
    const done = (settle: () => void) => {
      clearTimeout(late);
      settle();
      void asked.kill().catch(() => {});
      asked.close();
    };
    const late = setTimeout(() => done(() => reject(new Error("No answer in time"))), PATIENCE);
    asked.spawn({ cwd: "/", command: ["/bin/sh", "-c", LOOK, "sh", String(pid)], cols: 1000, rows: 4 }).catch((failure: unknown) => done(() => reject(failure)));
  });
}
