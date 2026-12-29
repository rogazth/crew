// What publishing a compiled page is, for the phone (scripts/phone-publish.mjs) and for the window (scripts/app-publish.mjs): made in a folder
// of its own, given out only if it comes out whole, in one step, with the one before at hand (`--back`).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { currentOf, dropOld, pointTo, releasesIn } from "./phone/releases.mjs";

export const root = fileURLToPath(new URL("..", import.meta.url));

/** `who` begins what is said, `whom` gets the page: "The phone", "The window". Ends the process when there is nothing to give. */
export async function publish({ home, who, whom, typesFailed = 1, projects = ["tsconfig.json"], make }) {
  mkdirSync(home, { recursive: true });
  const say = (line) => console.log(`${who}: ${line}`);

  function fail(why, status = 1) {
    console.error(`${who}: ${why}. ${existsSync(join(home, "current")) ? `${whom} keeps the page it has` : "There is no page yet"}`);
    process.exit(status);
  }

  function run(bin, args, env = {}) {
    const { status } = spawnSync(process.execPath, [join(root, "node_modules", bin), ...args], { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
    if (status !== 0) fail(`${bin.split("/")[0]} did not finish well`);
  }

  /** Its errors go in the message: that is all of this that scripts/phone-host.mjs writes down. */
  function checkTypes(project) {
    const { status, stdout } = spawnSync(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "--noEmit", "--pretty", "false", "-p", project], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
    if (status === 0) return;
    const errors = (stdout ?? "").split("\n").filter((line) => /error TS\d+/.test(line));
    const more = errors.length > 5 ? [`and ${errors.length - 5} more`] : [];
    fail(["the types do not hold", ...errors.slice(0, 5), ...more].join("\n  "), typesFailed);
  }

  if (process.argv.includes("--back")) {
    const all = releasesIn(home);
    const before = all[all.indexOf(currentOf(home)) - 1];
    if (!before) fail("there is none before this one");
    pointTo(home, before);
    say(`${whom.toLowerCase()} gets ${before} again`);
    process.exit(0);
  }

  const name = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  // What one that was stopped half way left.
  for (const left of readdirSync(home)) if (left.startsWith(".making-") && !runs(Number(left.slice(8)))) rmSync(join(home, left), { recursive: true, force: true });
  const making = join(home, `.making-${process.pid}`);
  process.on("exit", () => rmSync(making, { recursive: true, force: true }));

  for (const project of projects) checkTypes(project);
  // A build made elsewhere at the same time is not touched: this has a folder of its own.
  const build = (env) => run("vite/bin/vite.js", ["build", "--outDir", making, "--emptyOutDir", "--bypass-lock", "--logLevel", "warn"], env);
  const wrong = await make({ making, name, build });
  if (wrong) fail(wrong);

  renameSync(making, join(home, name));
  pointTo(home, name);
  dropOld(home);
  say(`${whom.toLowerCase()} gets ${name} now`);
}

function runs(pid) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}
