// Compiles the phone's page again when the code it is made of changes and then
// rests: other hands are in src/, and a change half made is not one to compile.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const MADE_OF = ["src", "public", "dev/phone", "index.html", "vite.config.ts", "package-lock.json"];
const TEST = /\.test\.[a-z]+$/;

const LOOK_MS = 5_000;
const REST_MS = 45_000;
/** Between two, so that one compiling is not all this machine does. */
const APART_MS = 180_000;
/** Whoever does something heavy here waits for it: scripts that build and test take it in turns. */
const TURNS = "/tmp/crew-pesado.lock";

/** One word for the code as it is on the disk now. */
export function codeNow(root) {
  const hash = createHash("sha1");
  const add = (path) => {
    // Gone between the list and this.
    const file = statSync(path, { throwIfNoEntry: false });
    if (file) hash.update(`${path}:${file.mtimeMs}:${file.size}\n`);
  };
  for (const part of MADE_OF) {
    const path = join(root, part);
    if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) add(path);
    else for (const entry of readdirSync(path, { recursive: true, withFileTypes: true })) if (entry.isFile() && !TEST.test(entry.name)) add(join(entry.parentPath, entry.name));
  }
  return hash.digest("hex");
}

/** `compile`: answers the code the phone's new page was made of, and null when it did not come out. `code`: that of the page it has. */
export function followCode({ read, code, compile, log = () => {}, look = LOOK_MS, rest = REST_MS, apart = APART_MS }) {
  let done = code;
  let seen = read();
  let since = 0;
  let next = 0;
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    const now = read();
    if (now !== seen) [seen, since] = [now, Date.now()];
    if (now === done || Date.now() - since < rest || Date.now() < next) return;
    busy = true;
    log("the code changed: compiling");
    const made = await compile().catch(() => null);
    log(made ? "the phone has a new page" : "the phone keeps the page it has");
    // One that did not come out waits for the next change: it would not come out again.
    done = made ?? now;
    next = Date.now() + apart;
    busy = false;
  }, look);
  return () => clearInterval(timer);
}

/** The code the page the phone has was made of. */
export const codeOf = (home) => (existsSync(join(home, "code")) ? readFileSync(join(home, "code"), "utf8") : null);

let child = null;
/** In its turn, and after whatever the person does. */
export function publishInTurn(home) {
  const publish = [process.execPath, fileURLToPath(new URL("../phone-publish.mjs", import.meta.url))];
  const command = ["nice", "-n", "15", ...publish];
  const [bin, ...args] = existsSync(TURNS) ? ["flock", TURNS, ...command] : command;
  return new Promise((over) => {
    // A group of its own, for all of it to stop with this process.
    child = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"], detached: true });
    child.stderr.on("data", (said) => /^phone:publish:/m.test(said) && process.stderr.write(said));
    child.once("error", () => over(null));
    child.once("close", (status) => over(status === 0 ? codeOf(home) : null)).once("close", () => (child = null));
  });
}

export function stopPublishing() {
  if (!child) return;
  try {
    process.kill(-child.pid);
  } catch {
    // It had just ended.
  }
}
