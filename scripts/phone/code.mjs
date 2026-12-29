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
/** Types can fail for a file the page is not made of, or one half made: they are looked at again without waiting for a change. */
const AGAIN_MS = 120_000;
/** What scripts/phone-publish.mjs ends with when the types do not hold. */
export const TYPES_FAILED = 75;
/** What `compile` answers then. */
export const AGAIN = Symbol("again");
/** Whoever does something heavy here waits for it: scripts that build and test take it in turns. */
const TURNS = "/tmp/crew-pesado.lock";
const GB = 1024 ** 3;
/** With this much free it does not wait. Making a page takes 1.5 GB at the most (measured), and the rest is left for what others start meanwhile. */
const ROOM = 4 * GB;
const PUBLISH = fileURLToPath(new URL("../phone-publish.mjs", import.meta.url));

/** One word for the code as it is on the disk now. */
export function codeNow(root, parts = MADE_OF) {
  const hash = createHash("sha1");
  const add = (path) => {
    // Gone between the list and this.
    const file = statSync(path, { throwIfNoEntry: false });
    if (file) hash.update(`${path}:${file.mtimeMs}:${file.size}\n`);
  };
  for (const part of parts) {
    const path = join(root, part);
    if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) add(path);
    else for (const entry of readdirSync(path, { recursive: true, withFileTypes: true })) if (entry.isFile() && !TEST.test(entry.name)) add(join(entry.parentPath, entry.name));
  }
  return hash.digest("hex");
}

/** `compile`: answers the code the phone's new page was made of, null when it did not come out, and AGAIN to try the same code later. `code`: that of the page it has. */
export function followCode({ read, code, compile, log = () => {}, look = LOOK_MS, rest = REST_MS, apart = APART_MS, again = AGAIN_MS }) {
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
    busy = false;
    if (made === AGAIN) {
      log(`the types do not hold: trying again in ${Math.round(again / 1000)} s`);
      next = Date.now() + again;
      return;
    }
    log(made ? "the phone has a new page" : "the phone keeps the page it has");
    // One that did not come out waits for the next change: it would not come out again.
    done = made ?? now;
    next = Date.now() + apart;
  }, look);
  return () => clearInterval(timer);
}

/** The code the page the phone has was made of. */
export const codeOf = (home) => (existsSync(join(home, "code")) ? readFileSync(join(home, "code"), "utf8") : null);

/** What the machine still has to give, in bytes. Null where it does not say. */
export function memoryLeft(read = () => readFileSync("/proc/meminfo", "utf8")) {
  try {
    const [, kilobytes] = /^MemAvailable:\s+(\d+) kB$/m.exec(read()) ?? [];
    return kilobytes ? Number(kilobytes) * 1024 : null;
  } catch {
    return null;
  }
}

let child = null;
/** After whatever the person does, and at once if there is memory to spare: else in its turn, or as soon as there is. */
export async function publishInTurn(home, { publish = [process.execPath, PUBLISH], turns = TURNS, left = memoryLeft, look = LOOK_MS } = {}) {
  const command = ["nice", "-n", "15", ...publish];
  const outcome = (status) => (status === 0 ? codeOf(home) : status === TYPES_FAILED ? AGAIN : null);
  const hasRoom = () => (left() ?? 0) >= ROOM;
  if (existsSync(turns) && !hasRoom()) {
    // Its first line says that its turn came: until then nothing is made, and it can be given up.
    const waits = run(["flock", turns, "sh", "-c", 'echo; exec "$@"', "sh", ...command]);
    let state = "waiting";
    child.stdout.once("data", () => state === "waiting" && (state = "making"));
    const timer = setInterval(() => {
      if (state !== "waiting" || !hasRoom()) return;
      state = "given up";
      stopPublishing();
    }, look);
    const status = await waits.finally(() => clearInterval(timer));
    if (state !== "given up") return outcome(status);
  }
  return outcome(await run(command));
}

/** Answers its status, or null if it was stopped or never ran. */
function run([bin, ...args]) {
  return new Promise((over) => {
    // A group of its own, for all of it to stop with this process.
    child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"], detached: true });
    child.stdout.resume();
    child.stderr.on("data", (said) => /^phone:publish:/m.test(said) && process.stderr.write(said));
    child.once("error", () => over(null));
    child.once("close", (status) => over(status)).once("close", () => (child = null));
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
