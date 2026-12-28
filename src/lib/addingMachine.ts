import type { InstallFailure, InstallStep, InstallStepId, SshHost, TailscaleDevice } from "./remotes";

/** How ssh is told to reach a machine. */
export type Reach = { ssh: string; user: string; sshPort: number | null };

/** What was typed as an address, `user@name:port` with only the name needed; null while ssh could not use it. */
export function reachOf(typed: string): Reach | null {
  const text = typed.trim().replace(/^ssh:\/\//, "").replace(/\/$/, "");
  const at = text.lastIndexOf("@");
  const [user, rest] = at < 0 ? ["", text] : [text.slice(0, at), text.slice(at + 1)];
  // One of version 6 has colons of its own.
  const [, name, port] = (rest.match(/:/g) ?? []).length > 1 ? [null, rest, undefined] : (/^([^:]*)(?::(\d+))?$/.exec(rest) ?? []);
  const sshPort = port === undefined ? null : Number(port);
  if (!name || name.startsWith("-") || user.startsWith("-") || /\s/.test(text) || (at >= 0 && !user) || (sshPort !== null && (sshPort < 1 || sshPort > 65535))) return null;
  return { ssh: name, user, sshPort };
}

/** What a machine is called at first: the first word of its address. One that is only numbers is called by all of it. */
export const nameFor = ({ ssh }: Pick<Reach, "ssh">): string => (/^[\d.]+$|:/.test(ssh) ? ssh : ssh.split(".")[0]!);

/** One that was found, to choose instead of typing it. `ip`: its address on Tailscale. */
export type Found = Reach & { key: string; name: string; line: string; ip: string | null; /** Why it can't be added. */ off: string | null };

type Known = { ssh: string | null; host: string | null };

/** The machines of the person's Tailscale and those their ssh knows by a name, each once, but for those that are in Crew. */
export function foundIn(devices: readonly TailscaleDevice[], hosts: readonly SshHost[], known: readonly Known[]): Found[] {
  const bare = (target: string) => target.replace(/^ssh:\/\//, "").replace(/^.*@/, "").replace(/:\d+$/, "");
  const added = new Set(known.flatMap(({ ssh, host }) => [ssh, host].flatMap((one) => (one ? [one, bare(one)] : []))));
  const taken = new Set<string>();
  const found: Found[] = [];
  for (const { self, ip, dns, host, os, reason } of devices) {
    const own = hosts.find(({ hostname, alias }) => [ip, dns, host].includes(hostname) || alias === host);
    if (own) taken.add(own.alias);
    if (self || reason === "Added" || [ip, dns, host, own?.alias ?? ""].some((one) => added.has(one))) continue;
    found.push({ key: `tailscale ${ip}`, name: host, line: reason ?? os, ip, off: reason, ssh: own?.alias ?? ip, user: own?.user ?? "", sshPort: null });
  }
  for (const { alias, hostname, user } of hosts) {
    if (taken.has(alias) || added.has(alias) || added.has(hostname) || found.some(({ ip }) => ip === hostname)) continue;
    found.push({ key: `ssh ${alias}`, name: alias, line: user ? `${user}@${hostname}` : hostname, ip: null, off: null, ssh: alias, user: "", sshPort: null });
  }
  return found.sort((a, b) => Number(a.off !== null) - Number(b.off !== null));
}

/** What is done on it, as it is said, and by which of the installer's own steps. */
export const DOING: readonly { name: string; of: readonly InstallStepId[] }[] = [
  { name: "Reach it", of: ["reach"] },
  { name: "Sign in", of: ["ssh"] },
  { name: "Look for an earlier install", of: ["existing"] },
  { name: "Install", of: ["upload", "service"] },
  { name: "Connect", of: ["pair", "clis"] },
];

export type Steps = Partial<Record<InstallStepId, InstallStep>>;
export type Shown = { name: string; state: "todo" | "doing" | "done" | "failed" | "there"; /** Of what is copied, from 0 to 1. */ part: number | null };

export function shownSteps(steps: Steps): Shown[] {
  return DOING.map(({ name, of }) => {
    const states = of.map((id) => steps[id]?.state);
    const { received, total, state } = steps.upload ?? {};
    const part = of.includes("upload") && state === "running" && received !== undefined && total ? received / total : null;
    const failed = states.includes("error");
    const there = states.every((one) => one === "skipped");
    const done = states.every((one) => one === "done" || one === "skipped");
    return { name, part, state: failed ? "failed" : there ? "there" : done ? "done" : states.some(Boolean) ? "doing" : "todo" };
  });
}

/** Why it could not be added, and what the person can do. */
export type Trouble = { title: string; todo: string; /** To run once in a terminal. */ command: string | null; /** What they may have to say another way. */ asks: "user" | "port" | null };

/** In the person's words. What none of these tells keeps its own. */
export function troubleOf({ code, message, fix = null }: Pick<InstallFailure, "code" | "message"> & { fix?: string | null | undefined }): Trouble {
  if (/Host key verification failed|REMOTE HOST IDENTIFICATION/i.test(message))
    return { title: "It is not the machine it was", todo: "Its key is another since the last time. If you know why, forget the old one in a terminal, then try again.", command: fix && `ssh-keygen -R ${hostIn(fix)}`, asks: null };
  if (/unknown host|Could not resolve hostname|ENOTFOUND/i.test(message)) return { title: "There is no machine at that address", todo: "Check how it is written.", command: null, asks: null };
  if (code === "auth") return { title: "It refused the sign-in", todo: "It has to know your SSH key. Run this once in a terminal, or sign in as someone else.", command: fix, asks: "user" };
  if (/Connection refused|ECONNREFUSED/i.test(message) && code === "unreachable") return { title: "It does not take SSH connections", todo: "Turn on SSH (remote login) on it, then try again.", command: null, asks: null };
  if (code === "unreachable") return { title: "It does not answer", todo: "Check that it is on and connected to the internet.", command: null, asks: null };
  if (code === "port") return { title: "Its port is taken", todo: "Something else on it uses it. Choose another one.", command: null, asks: "port" };
  const already = /already (?:added|in Crew) as (.+?) \(/.exec(message);
  if (already) return { title: `It was added already, as ${already[1]}`, todo: "Choose another machine.", command: null, asks: null };
  if (/is not a Linux architecture|no Linux build/i.test(message)) return { title: "It can’t be set up", todo: "It has to be a Linux machine, with an Intel, AMD or ARM processor.", command: null, asks: null };
  return { title: "It could not be set up", todo: message, command: null, asks: null };
}

const hostIn = (command: string) => command.split(" ").at(-1)!.replace(/^.*@/, "");
