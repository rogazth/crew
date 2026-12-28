import type { EnvLink } from "./client/registry";
import { ago, elapsed } from "./time";

/** How a link reads in a word or two: its latency when it is up. */
export function statusText(link: EnvLink): string {
  if (link.mismatch) return "Can’t connect";
  if (link.status === "online") return link.latency !== null ? `${link.latency} ms` : "Online";
  if (link.status === "connecting") return "Connecting…";
  return "Off";
}

/** Whether nothing can be done there now. One that is still connecting may answer in a moment. */
export function isOff(link: Pick<EnvLink, "status" | "mismatch">): boolean {
  return link.mismatch || link.status === "offline";
}

/** Whether a machine is on, in a row that lists it: "On", "Off, last seen 2h ago". */
export function machineState(link: EnvLink, now = Date.now()): string {
  if (link.mismatch) return "Can’t connect";
  if (link.status === "online") return "On";
  if (link.status === "connecting") return "Connecting…";
  const seen = lastSeenText(link, now);
  return seen ? `Off, ${seen}` : "Off";
}

/** "last seen 2h ago"; null for a machine this window never reached. */
export function lastSeenText(link: Pick<EnvLink, "lastSeen">, now = Date.now()): string | null {
  if (link.lastSeen === null) return null;
  const since = ago(link.lastSeen, now);
  return `last seen ${since === "now" ? "just now" : since}`;
}

/** Why its sessions can't be used now, as short as a row of a list takes it: "Off 2h", "Can’t connect". Null when they can. */
export function offText(link: EnvLink | null, now = Date.now()): string | null {
  if (!link || !isOff(link)) return null;
  if (link.mismatch) return "Can’t connect";
  // A minute reads "now" and one unit is enough past the hour: "Off", "Off 40m", "Off 2h", "Off 3d".
  const since = link.lastSeen === null ? "now" : (elapsed(link.lastSeen, now).split(" ")[0] ?? "now");
  return since === "now" ? "Off" : `Off ${since}`;
}

/** How ssh reaches it: `user@alias` from ~/.ssh/config, `user@host`, or `ssh://user@host:port`. */
export function whereOf(link: EnvLink): string {
  const target = link.ssh ?? link.host;
  if (!target) return "";
  if (target.startsWith("ssh://")) {
    const rest = target.slice("ssh://".length);
    return link.user && !rest.includes("@") ? `ssh://${link.user}@${rest}` : target;
  }
  return link.user ? `${link.user}@${target}` : target;
}

/** The bare host of an ssh target: no `ssh://`, user or port. */
export function bareHost(target: string): string {
  const rest = target.replace(/^ssh:\/\//, "");
  const host = rest.slice(rest.lastIndexOf("@") + 1);
  return host.replace(/:\d+$/, "");
}
