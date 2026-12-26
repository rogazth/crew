// Every workspace works in its own folder. One opened on a folder of the user's, from before that, moves into its own
// when Crew starts: the folder stays where it was, as it was, with a link to it, and shows linked in the settings.
// Its old chat goes on in that folder; a new chat, a terminal and a new branch are in the workspace's. One whose
// folder holds the workspace's own has no link, and says why. On a machine that never ran a workspace, a terminal has
// its folder made first, and keeps what is typed meanwhile; when it can't be, the terminal says so and opens nowhere
// else. A linked folder that goes and comes back works again without a restart.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, readlink, realpath, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Session, Workspace } from "../src/lib/types.ts";
import type { CentralStatus } from "../src/lib/protocol.ts";
import {
  addRemote,
  composerOf,
  launchCrew,
  machineIs,
  MOD,
  openShell,
  pressChord,
  remoteRequest,
  sendInChat,
  sessionRow,
  sessions,
  startChat,
  terminalIn,
  turnOver,
  typeInTerminal,
  waitFor,
  workspaceMark,
  type Crew,
  type RemoteDaemon,
} from "./harness.ts";

/** `E2E_SHOTS=<dir>` leaves pictures there, light and dark, with longer names and paths. */
const SHOTS = process.env.E2E_SHOTS;
const STUDIO = SHOTS ? "studio-in-the-back-office-second-floor" : "studio";
const SHOP = SHOTS ? "storefront-for-the-northern-region-and-the-islands" : "shop";
const HOLDS = SHOTS ? "Everything the deployer looks after on this server" : "deployer";

let crew: Crew;
let studio: RemoteDaemon | null = null;
let shop: Workspace;
let source: string;
let old: Session;
/** How many times the old chat's CLI had started before the move. */
let launches = 0;

async function shot(name: string): Promise<void> {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await crew.window.emulateMedia({ colorScheme });
    await crew.window.waitForTimeout(350);
    await crew.window.screenshot({ path: path.join(SHOTS, `${name}-${colorScheme}.png`) });
  }
}

const row = async (id: string) => (await crew.request<Workspace[]>("workspace_list")).find((workspace) => workspace.id === id)!;
const statusOf = (dir: string) => crew.git(dir, "status", "--porcelain");

/** Where the shell on screen is. */
async function pwd(name: string): Promise<string> {
  const written = path.join(crew.root, `${name}.txt`);
  // Typed once, however early: what comes before the shell waits for it.
  await typeInTerminal(crew, `pwd > '${written}'`);
  return waitFor(async () => (await readFile(written, "utf8").catch(() => "")).trim(), {
    message: "the terminal writes where it is",
    timeout: 20_000,
  });
}

/** The folders a chat's CLI started in, in order. */
const ranIn = async (chat: Session) =>
  Promise.all((await crew.claudeLaunches()).filter((launch) => launch.argv.includes(chat.id)).map((launch) => realpath(launch.cwd)));

/** Where a chat's CLI starts next, once it has more than `known` times. */
const startsAfter = (chat: Session, known: number) =>
  waitFor(async () => (await ranIn(chat))[known], { message: "the chat's CLI starts" });

/** How many times ⌘F finds `text` in the terminal on screen. */
async function found(text: string): Promise<number> {
  const field = crew.window.getByLabel("Find in terminal").filter({ visible: true });
  if ((await field.count()) === 0) await pressChord(crew, `${MOD}+f`);
  await field.fill("");
  await field.fill(text);
  await crew.window.waitForTimeout(150);
  const count = (await crew.window.locator("[data-find-bar]").filter({ visible: true }).locator("[data-find-count]").textContent()) ?? "";
  return Number(/of (\d+)/.exec(count)?.[1] ?? 0);
}

async function openSettings() {
  await crew.window
    .getByRole("navigation", { name: "Workspace", exact: true })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  const dialog = crew.window.getByRole("dialog", { name: "Workspace settings" });
  await dialog.waitFor();
  return dialog;
}

async function closeSettings() {
  await crew.window.keyboard.press("Escape");
  await crew.window.getByRole("dialog", { name: "Workspace settings" }).waitFor({ state: "detached" });
}

before(async () => {
  crew = await launchCrew({ repos: [] });
  crew.window.setDefaultTimeout(15_000);
  source = await crew.makeRepo(SHOP, { "README.md": "# shop\n", "src/cart.ts": "export const cart = [];\n" });
  shop = await crew.addWorkspace(source, SHOP);
});

after(async () => {
  await studio?.stop();
  await crew?.close();
});

test("a workspace opened on a folder moves into its own at the next start, and the folder stays as it was", async () => {
  assert.equal(shop.path, source, "it still starts in the folder");
  old = await startChat(crew, "Started in the old folder", () => sessions(crew, shop.id));
  await crew.window.getByText("Started in the old folder").filter({ visible: true }).first().waitFor();
  assert.equal(await startsAfter(old, 0), await realpath(source));

  await turnOver(crew);
  await writeFile(path.join(source, "README.md"), "# shop, half edited\n");
  await writeFile(path.join(source, "draft.txt"), "a draft\n");
  const status = await statusOf(source);
  const head = await crew.git(source, "rev-parse", "HEAD");
  // One whose folder has the workspace's own somewhere inside.
  const work = path.dirname(path.dirname(shop.root!));
  await mkdir(work, { recursive: true });
  const holds = await crew.request<Workspace>("workspace_create", { name: HOLDS, path: work });

  launches = (await ranIn(old)).length;
  crew = await crew.restart();
  crew.window.setDefaultTimeout(15_000);
  shop = await row(shop.id);
  assert.equal(shop.path, shop.root);
  const link = path.join(shop.root!, SHOP);
  assert.equal(await realpath(await readlink(link)), await realpath(source));
  assert.equal(await statusOf(source), status, "what wasn't committed is there");
  assert.equal(await crew.git(source, "rev-parse", "HEAD"), head);
  assert.equal(await readFile(path.join(source, "README.md"), "utf8"), "# shop, half edited\n");

  await workspaceMark(crew, SHOP).click();
  const settings = await openSettings();
  await settings.locator(`[data-repo="${SHOP}"]`).getByText("Linked", { exact: true }).waitFor();
  await settings.getByText("Stays in").waitFor();
  assert.equal(await settings.getByText(/bring/i).count(), 0);
  await settings.locator(`[data-repo="${SHOP}"]`).scrollIntoViewIfNeeded();
  await shot("01-linked");
  await settings.getByRole("button", { name: "Add repository" }).click();
  await crew.window.getByText("Link a folder").scrollIntoViewIfNeeded();
  await shot("02-link-a-folder");
  await crew.window.keyboard.press("Escape");
  await closeSettings();

  const after = await row(holds.id);
  assert.equal(after.path, after.root);
  assert.equal(existsSync(path.join(after.root!, path.basename(work))), false, "no link to a folder around it");
  await workspaceMark(crew, HOLDS).click();
  const holding = await openSettings();
  await holding.getByText("This workspace’s folder is inside it, so there’s no link. Chats know where it is.").waitFor();
  await holding.locator("[data-repo]").getByText("Stays in").waitFor();
  await holding.locator("[data-repo]").scrollIntoViewIfNeeded();
  await shot("03-holds");
  await closeSettings();
});

test("the old chat goes on in its folder; a new chat, a terminal and a branch are in the workspace's", async () => {
  await workspaceMark(crew, SHOP).click();
  await sessionRow(crew, old).click({ force: true });
  await crew.window.getByText("Started in the old folder").filter({ visible: true }).first().waitFor();
  await composerOf(crew, old).waitFor();
  await sendInChat(crew, "Still there?");
  assert.equal(await startsAfter(old, launches), await realpath(source));
  await shot("04-old-chat");

  await openShell(crew);
  assert.equal(await realpath(await pwd("here")), await realpath(shop.root!));

  const fresh = await startChat(crew, "Started in the new folder", () => sessions(crew, shop.id));
  assert.equal(await startsAfter(fresh, 0), await realpath(shop.root!));

  const tree = await crew.request<{ path: string }>("worktree_add", { path: (await row(shop.id)).branchBase!.path, branch: "feat/cart" });
  assert.ok((await realpath(tree.path)).startsWith(path.join(await realpath(shop.root!), ".crew/worktrees") + path.sep), tree.path);
  assert.match(await crew.git(source, "worktree", "list"), /feat\/cart/, "git keeps it with the folder's repository");
});

test("a linked folder that goes says so, and works again once it is back", async () => {
  const seen = () => crew.window.evaluate(() => void window.dispatchEvent(new Event("focus")));
  const away = `${source}-unplugged`;
  await rename(source, away);
  await workspaceMark(crew, SHOP).click();
  const settings = await openSettings();
  await seen();
  const linked = settings.locator(`[data-repo="${SHOP}"]`);
  await linked.getByText("Folder not found", { exact: true }).waitFor();
  await linked.getByText("Its folder can’t be found. Connect its disk, or put it back where it was.").waitFor();
  await linked.scrollIntoViewIfNeeded();
  await shot("06-away");
  await rename(away, source);
  await seen();
  await linked.getByText("Linked", { exact: true }).waitFor();
  await closeSettings();
  assert.equal((await row(shop.id)).branchBase?.path, await realpath(source));
});

test("a second start changes nothing, and taking the folder out leaves it", async () => {
  crew = await crew.restart();
  crew.window.setDefaultTimeout(15_000);
  assert.deepEqual(await row(shop.id).then(({ path, root, repos }) => ({ path, root, repos })), {
    path: shop.path,
    root: shop.root,
    repos: shop.repos,
  });
  await workspaceMark(crew, SHOP).click();
  const settings = await openSettings();
  await settings.getByRole("button", { name: `Remove ${SHOP}`, exact: true }).click();
  await settings.locator("[data-empty]").first().waitFor();
  await closeSettings();
  assert.equal(existsSync(path.join(shop.root!, SHOP)), false, "the link goes");
  assert.equal(await readFile(path.join(source, "draft.txt"), "utf8"), "a draft\n", "the folder stays");
});

test("a terminal on a machine that never ran the workspace has its folder made first, or says why not", async () => {
  // Made before studio shares the list: one made after gets its folder there by itself.
  const rows: Workspace[] = [];
  for (const name of ["Launch", SHOTS ? "Spring campaign for the northern region" : "Refused"]) {
    rows.push(await crew.request<Workspace>("workspace_create_new", { name, repos: [] }));
  }
  studio = await addRemote(crew, STUDIO, { direct: true });
  const remote = studio;
  await waitFor(async () => (await remoteRequest<CentralStatus>(remote, "central_status")).central !== null, {
    message: "studio follows this Mac's list",
    timeout: 20_000,
  });
  await machineIs(crew, STUDIO, "on");
  const there = async (id: string) => (await remoteRequest<Workspace[]>(remote, "workspace_list")).find((workspace) => workspace.id === id);
  /** A workspace no machine has run, with a terminal of studio's in its strip, as a window opening again finds one. */
  const withTerminal = async (made: Workspace) => {
    await waitFor(async () => (await there(made.id)) !== undefined, { message: "studio lists it" });
    assert.equal((await there(made.id))!.path, "");
    const id = `terminal:${made.id}#${remote.id}`;
    await crew.request("state_set", {
      key: `tabs:${made.id}`,
      value: JSON.stringify({ tabs: [{ id, kind: "stub", stub: "terminal", title: "Terminal", machine: remote.id }], activeId: id }),
    });
    return made;
  };

  const launch = await withTerminal(rows[0]!);
  const refused = await withTerminal(rows[1]!);
  await crew.reload();
  // The machine takes its time to make the folder: what is typed meanwhile runs whole once there is a shell.
  const pid = Number(execFileSync("pgrep", ["-f", `crewd serve --listen 127.0.0.1:${remote.port} `], { encoding: "utf8" }).trim());
  process.kill(pid, "SIGSTOP");
  const typed = path.join(crew.root, "typed.txt");
  try {
    await workspaceMark(crew, "Launch").click();
    await typeInTerminal(crew, `echo one two three > '${typed}'`);
    assert.ok((await found("Getting this workspace ready…")) > 0, "the terminal says what it waits for");
    await crew.window.keyboard.press("Escape");
    await shot("07-getting-ready");
  } finally {
    process.kill(pid, "SIGCONT");
  }
  await waitFor(async () => (await readFile(typed, "utf8").catch(() => "")).trim() === "one two three", {
    message: "what was typed runs whole",
    timeout: 20_000,
  });
  assert.equal(await found("Getting this workspace ready"), 0, "and what it said goes");
  await crew.window.keyboard.press("Escape");
  const at = await pwd("there");
  const made = (await there(launch.id))!;
  assert.notEqual(made.path, "");
  assert.equal(await realpath(at), await realpath(made.root!));
  // Its workspace saying where it is now starts no other shell.
  await typeInTerminal(crew, "KEPT=yes");
  await crew.window.waitForTimeout(1_000);
  const kept = path.join(crew.root, "kept.txt");
  await typeInTerminal(crew, `echo "$KEPT" > '${kept}'`);
  await waitFor(async () => (await readFile(kept, "utf8").catch(() => "")).trim() === "yes", { message: "it is the same shell" });

  const workspaces = path.dirname(made.root!);
  await chmod(workspaces, 0o500);
  try {
    await workspaceMark(crew, refused.name).click();
    await terminalIn(crew.window).filter({ visible: true }).waitFor();
    await waitFor(async () => (await found("Permission denied")) > 0, { message: "the terminal says why it can't start" });
    await crew.window.keyboard.press("Escape");
    await shot("05-terminal-refused");
    assert.equal((await there(refused.id))!.path, "");
  } finally {
    await chmod(workspaces, 0o755);
  }
});
