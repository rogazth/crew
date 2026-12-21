// The same repo path on two machines is two repos: each one's worktrees show
// its own changes, and removing one is asked of the machine on screen.
// The two machines share this disk here, which is what makes the paths the
// same, so the other one's git is configured to count the same files apart:
// it takes `*.gen` for binary and ignores `*.local`.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import {
  addRemote,
  holdsFor,
  launchCrew,
  newWorktree,
  openFolderOn,
  returnToWindow,
  waitFor,
  workspaceMark,
  worktreeHeader,
  type Crew,
  type RemoteDaemon,
} from "./harness.ts";

let crew: Crew;
let remote: RemoteDaemon;
let tree: string;

before(async () => {
  crew = await launchCrew({ repos: [{ name: "studio", files: { "a.txt": "one\n", "b.gen": "one\n" } }] });
  const folder = crew.workspaces[0]!.path;
  await newWorktree(crew, "feature");
  tree = path.join(crew.worktrees, "studio/feature");
  await waitFor(() => existsSync(path.join(tree, "a.txt")), { message: "the worktree is made" });
  await writeFile(path.join(tree, "a.txt"), "one\ntwo\n");
  await writeFile(path.join(tree, "b.gen"), "one\ntwo\nthree\nfour\nfive\nsix\n");
  await writeFile(path.join(tree, "c.local"), "mine\n");

  const attributes = path.join(crew.root, "remote-attributes");
  const excludes = path.join(crew.root, "remote-excludes");
  await writeFile(attributes, "*.gen binary\n");
  await writeFile(excludes, "*.local\n");
  remote = await addRemote(crew, "devbox", {
    env: {
      GIT_CONFIG_COUNT: "2",
      GIT_CONFIG_KEY_0: "core.attributesFile",
      GIT_CONFIG_VALUE_0: attributes,
      GIT_CONFIG_KEY_1: "core.excludesFile",
      GIT_CONFIG_VALUE_1: excludes,
    },
  });
  await openFolderOn(crew, remote, folder, "far");
});

after(async () => {
  await remote?.stop();
  await crew?.close();
});

/** What each machine's git makes of the worktree. */
const HERE = { diff: "+6 −0", lost: "3 uncommitted changes" };
const FAR = { diff: "+1 −0", lost: "2 uncommitted changes" };

async function go(where: "studio" | "far") {
  await workspaceMark(crew, where).click();
  await waitFor(async () => (await workspaceMark(crew, where).getAttribute("aria-current")) !== null, { message: `${where} is on screen` });
}

async function shows(diff: string, message: string) {
  const header = worktreeHeader(crew, "feature");
  await header.waitFor();
  const reads = async () => (await header.innerText()).replace(/\s+/g, " ").includes(diff);
  await waitFor(reads, { timeout: 10_000, message });
  await holdsFor(500, async () => (await reads()) || (await header.innerText()), message);
}

/** The removal prompt of the worktree on screen. */
async function askRemove() {
  await worktreeHeader(crew, "feature").click({ button: "right" });
  await crew.window.getByRole("menu").getByRole("menuitem", { name: "Remove worktree" }).click();
  const alert = crew.window.getByRole("alertdialog");
  await alert.waitFor();
  return alert;
}

test("each machine's worktrees show its own changes", async () => {
  for (const [where, expected] of [["studio", HERE], ["far", FAR], ["studio", HERE], ["far", FAR]] as const) {
    await go(where);
    await returnToWindow(crew);
    await shows(expected.diff, `${where} shows its own diff`);
    const alert = await askRemove();
    assert.match(await alert.innerText(), new RegExp(expected.lost), `${where} counts its own changes`);
    await alert.getByRole("button", { name: "Cancel" }).click();
    await alert.waitFor({ state: "detached" });
  }
});

test("removing a worktree is asked of the machine on screen, with the other one off", async () => {
  // The other machine answers last for this path, then goes off.
  await go("far");
  await shows(FAR.diff, "the other machine's changes");
  await remote.stop();
  await go("studio");
  await returnToWindow(crew);
  await shows(HERE.diff, "this Mac's changes");
  const alert = await askRemove();
  await alert.getByRole("button", { name: "Remove" }).click();
  await alert.waitFor({ state: "detached", timeout: 15_000 });
  await waitFor(() => !existsSync(tree), { message: "this Mac removed it" });
});
