// Compiles the page for the phone (scripts/phone-host.mjs) and gives it to it
// only if it comes out whole: its types hold, it builds, and a browser draws
// it. If not, the phone goes on with the one it has.
//
// Never by itself on a change: what is half written in src/ can compile.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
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

const making = join(home, `.making-${process.pid}`);
process.on("exit", () => rmSync(making, { recursive: true, force: true }));

run("typescript/bin/tsc", ["--noEmit"]);
// A build made elsewhere at the same time is not touched: this has a folder of its own.
run("vite/bin/vite.js", ["build", "--outDir", making, "--emptyOutDir", "--logLevel", "warn"], { VITE_PHONE: "1", VITE_PRETEND: "", CREW_WEB_DAEMON: "" });
dress();
const wrong = await drawn(making);
if (wrong) fail(wrong);

const name = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
renameSync(making, join(home, name));
pointTo(home, name);
dropOld(home);
console.log(`phone:publish: the phone gets ${name} the next time it opens`);

/** What makes it something to keep on the home screen, which no other window needs. */
function dress() {
  const from = join(root, "dev/phone");
  for (const file of ["manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png", "icon-mask-512.png"]) writeFileSync(join(making, file), readFileSync(join(from, file)));
  const page = join(making, "index.html");
  const html = readFileSync(page, "utf8");
  const viewport = /<meta name="viewport"[^>]*>/;
  if (!viewport.test(html)) fail("index.html has no viewport to change");
  writeFileSync(page, html.replace(viewport, () => readFileSync(join(from, "head.html"), "utf8").trim()));
}

function run(bin, args, env = {}) {
  const { status } = spawnSync(process.execPath, [join(root, "node_modules", bin), ...args], { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
  if (status !== 0) fail(`${bin.split("/")[0]} did not finish well`);
}

function fail(why) {
  console.error(`phone:publish: ${why}. ${existsSync(join(home, "current")) ? "The phone keeps the page it has" : "There is no page yet"}`);
  process.exit(1);
}
