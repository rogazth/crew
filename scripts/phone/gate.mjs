// Who gets in. `tailscale serve` takes what comes from the tailnet, says in
// Tailscale-User-Login who it is, and drops that header from whoever sends it
// by hand. Only the person this machine is signed in as passes: a machine with
// a tag, or someone else's, has no login or another one.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Whose machine this is and what it is called on the tailnet, by `tailscale status --json`. */
export async function readOwner(status = readStatus) {
  const { Self, User } = JSON.parse(await status());
  const login = User?.[Self?.UserID]?.LoginName;
  const name = Self?.DNSName?.replace(/\.$/, "").toLowerCase();
  if (!login || !name) throw new Error("tailscale does not say who this machine is signed in as");
  return { login: login.toLowerCase(), name };
}

const readStatus = async () => (await run("tailscale", ["status", "--json"], { maxBuffer: 16 * 1024 * 1024, timeout: 10_000 })).stdout;

/** Why a request does not pass, or null. `socket`: a browser always says where a socket comes from, so one that does not is none. */
export function refusal(headers, owner, { socket = false } = {}) {
  const host = parse(`http://${headers.host}`);
  // A name of somebody else's that leads here: the page of another site would be of the same origin.
  if (!host || !(LOOPBACK.has(host.hostname) || host.hostname === owner.name)) return "host";
  const { origin } = headers;
  if (origin === undefined ? socket : parse(origin)?.host !== host.host) return "origin";
  const site = headers["sec-fetch-site"];
  if (site === "cross-site" && headers["sec-fetch-mode"] !== "navigate") return "origin";
  if (headers["tailscale-user-login"]?.toLowerCase() !== owner.login) return "login";
  return null;
}

function parse(url) {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}
