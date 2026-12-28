// Compiles the page for the phone (scripts/phone-host.mjs) and gives it to it
// only if it comes out whole: its types hold, it builds with the designs and
// nothing acted out (src/lib/pretend.ts), and a browser draws it. If not, the
// phone goes on with the one it has.
//
// scripts/phone-host.mjs runs it by itself when the code changes and rests.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { actedIn } from "./phone/acted.mjs";
import { codeNow, TYPES_FAILED } from "./phone/code.mjs";
import { dress } from "./phone/dress.mjs";
import { drawn } from "./phone/drawn.mjs";
import { currentOf, dropOld, pointTo, releasesIn } from "./phone/releases.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const home = process.env.CREW_PHONE_RELEASES || join(homedir(), ".crew-dev/phone");
mkdirSync(home, { recursive: true });

if (process.argv.includes("--back")) {
  const all = releasesIn(home);
  const before = all[all.indexOf(currentOf(home)) - 1];
  if (!before) fail("there is none before this one");
  pointTo(home, before);
  console.log(`phone:publish: the phone gets ${before} again`);
  process.exit(0);
}

const name = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
// Read before it is compiled: what changes meanwhile is for the next one.
const from = codeNow(root);
// What one that was stopped half way left.
for (const left of readdirSync(home)) if (left.startsWith(".making-") && !runs(Number(left.slice(8)))) rmSync(join(home, left), { recursive: true, force: true });
const making = join(home, `.making-${process.pid}`);
process.on("exit", () => rmSync(making, { recursive: true, force: true }));

checkTypes();
// A build made elsewhere at the same time is not touched: this has a folder of its own.
run("vite/bin/vite.js", ["build", "--outDir", making, "--emptyOutDir", "--bypass-lock", "--logLevel", "warn"], { VITE_PRETEND: "designs", CREW_WEB_DAEMON: "" });
dress(making, name);
const wrong = actedIn(making) ?? (await drawn(making));
if (wrong) fail(wrong);

renameSync(making, join(home, name));
pointTo(home, name);
dropOld(home);
writeFileSync(join(home, "code"), from);
console.log(`phone:publish: the phone gets ${name} now`);

function runs(pid) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

/** Its errors go in the message: that is all of this that scripts/phone-host.mjs writes down. */
function checkTypes() {
  const { status, stdout } = spawnSync(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "--noEmit", "--pretty", "false"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  if (status === 0) return;
  const errors = (stdout ?? "").split("\n").filter((line) => /error TS\d+/.test(line));
  const more = errors.length > 5 ? [`and ${errors.length - 5} more`] : [];
  fail(["the types do not hold", ...errors.slice(0, 5), ...more].join("\n  "), TYPES_FAILED);
}

function run(bin, args, env = {}) {
  const { status } = spawnSync(process.execPath, [join(root, "node_modules", bin), ...args], { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
  if (status !== 0) fail(`${bin.split("/")[0]} did not finish well`);
}

function fail(why, status = 1) {
  console.error(`phone:publish: ${why}. ${existsSync(join(home, "current")) ? "The phone keeps the page it has" : "There is no page yet"}`);
  process.exit(status);
}
