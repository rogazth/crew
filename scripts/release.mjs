// Cuts a release from any machine: `npm run release -- <patch|minor|major|X.Y.Z>`.
// Stops when development added more than one migration since the last release.
// Pushes master and waits for Audit to pass on it (scripts/release-audit.mjs), then
// bumps the version everywhere it lives, commits, tags and pushes master and the
// tag together. The tag starts .github/workflows/release.yml, which builds the app
// on a macOS runner and publishes the GitHub release (scripts/release-publish.mjs).
// Needs only node, git and push access, and gh to ask Audit: no Rust, zig or Mac.
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { auditCommit, canAskAudit } from "./release-audit.mjs";
import { lastRelease, newMigrations } from "./release/migrations.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const BRANCH = "master";
const STORE = "crates/crew-core/src/store.rs";
// The workspace crates whose version Cargo.lock records.
const CRATES = ["crew-cli", "crew-core", "crew-protocol", "crewd"];

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: options.capture ? ["ignore", "pipe", "inherit"] : "inherit",
      cwd: ROOT,
    });
    let out = "";
    child.stdout?.on("data", (chunk) => {
      out += chunk.toString();
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve(out.trim());
      else reject(new Error(`${command} ${args.join(" ")} exited ${code}`));
    });
  });
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function nextVersion(current, bump) {
  if (/^\d+\.\d+\.\d+$/.test(bump)) return bump;
  const [major, minor, patch] = current.split(".").map(Number);
  if (bump === "patch") return `${major}.${minor}.${patch + 1}`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  if (bump === "major") return `${major + 1}.0.0`;
  return null;
}

function newer(next, current) {
  const a = next.split(".").map(Number);
  const b = current.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

// Swaps exactly one match, so a file that changed shape fails loudly instead of
// shipping with a stale version.
function replaceOnce(text, pattern, replacement, file) {
  const matches = text.match(new RegExp(pattern, "gm")) ?? [];
  if (matches.length !== 1) fail(`Expected one version line in ${file}, found ${matches.length}.`);
  return text.replace(new RegExp(pattern, "m"), replacement);
}

async function edit(file, change) {
  const full = path.join(ROOT, file);
  await writeFile(full, change(await readFile(full, "utf8")));
}

const bump = process.argv[2];
if (!bump) fail("Usage: npm run release -- <patch|minor|major|X.Y.Z>");

const { version: current } = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8"));
const version = nextVersion(current, bump);
if (!version) fail(`"${bump}" is not patch, minor, major or a version like 1.2.3.`);
if (!newer(version, current)) fail(`${version} is not newer than the current ${current}.`);
const tag = `v${version}`;

if (await run("git", ["status", "--porcelain"], { capture: true })) {
  fail("The working tree is dirty. Commit or stash before releasing.");
}
const branch = await run("git", ["branch", "--show-current"], { capture: true });
if (branch !== BRANCH) fail(`Releases are cut from ${BRANCH}; this is ${branch || "a detached HEAD"}.`);

await run("git", ["fetch", "origin", BRANCH, "--tags"]);
const behind = await run("git", ["rev-list", "--count", `HEAD..origin/${BRANCH}`], { capture: true });
if (behind !== "0") fail(`${BRANCH} is ${behind} commits behind origin. Pull first.`);
if (await run("git", ["tag", "--list", tag], { capture: true })) fail(`${tag} already exists.`);

// Before anything is pushed: a release carries one change of the schema, however many development made.
const released = lastRelease((await run("git", ["tag", "--merged", "HEAD"], { capture: true })).split("\n"));
if (released) {
  const count = newMigrations(
    await run("git", ["show", `${released}:${STORE}`], { capture: true }),
    await run("git", ["show", `HEAD:${STORE}`], { capture: true }),
  );
  if (count > 1) fail(`There are ${count} migrations since ${released}, and a release carries one. Join them first: .claude/skills/release/SKILL.md.`);
}

// The Release workflow refuses to publish while Audit fails, so a tag on a commit Audit
// rejects only burns the version. Audit is asked about this very commit before it is
// tagged: its last run on master knows nothing of commits made since, nor of an advisory
// published after it. The commits go up first, without the tag, so Audit can read them;
// a red Audit then leaves master ahead and no version spent.
if (await canAskAudit()) {
  const head = await run("git", ["rev-parse", "HEAD"], { capture: true });
  const ahead = await run("git", ["rev-list", "--count", `origin/${BRANCH}..HEAD`], { capture: true });
  if (ahead !== "0") await run("git", ["push", "origin", BRANCH]);
  const audit = await auditCommit(head, BRANCH, { pushed: ahead !== "0" });
  if (!audit.passed) {
    fail(`${audit.reason} Nothing was tagged, and the Release workflow publishes nothing until Audit passes.${audit.url ? `\n  ${audit.url}` : ""}`);
  }
} else {
  console.warn("Could not ask GitHub's Audit about this commit (is gh installed and signed in?). Releasing anyway.");
}

await edit("package.json", (text) =>
  replaceOnce(text, `^  "version": "${current}",$`, `  "version": "${version}",`, "package.json"),
);
// The lockfile carries the version twice: at the top and under packages[""].
await edit("package-lock.json", (text) => {
  const top = replaceOnce(text, `^  "version": "${current}",$`, `  "version": "${version}",`, "package-lock.json");
  // Keyed on the name, since a dependency can sit at the same version.
  return replaceOnce(
    top,
    `^      "name": "crew",\\n      "version": "${current}",$`,
    `      "name": "crew",\n      "version": "${version}",`,
    "package-lock.json",
  );
});
await edit("Cargo.toml", (text) =>
  replaceOnce(text, `^version = "${current}"$`, `version = "${version}"`, "Cargo.toml"),
);
await edit("Cargo.lock", (text) =>
  CRATES.reduce(
    (lock, crate) =>
      replaceOnce(
        lock,
        `^name = "${crate}"\\nversion = "${current}"$`,
        `name = "${crate}"\nversion = "${version}"`,
        `Cargo.lock (${crate})`,
      ),
    text,
  ),
);

await run("git", ["add", "package.json", "package-lock.json", "Cargo.toml", "Cargo.lock"]);
await run("git", ["commit", "-m", `chore: bump the version to ${version}`]);
await run("git", ["tag", tag]);
// Atomic: the tag never reaches origin without the commit it points at.
await run("git", ["push", "--atomic", "origin", BRANCH, tag]);

console.log(`\nPushed ${tag}. The Release workflow builds and publishes it:`);
console.log("  gh run watch $(gh run list --workflow release.yml --limit 1 --json databaseId --jq '.[0].databaseId')");
