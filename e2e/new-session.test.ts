// A new session against the real daemon, here and on another machine: its page is there and has the keys at once, its machine makes it with the first
// letter, it is on no list until something is said in it, it goes when nothing was, it can work in another folder or on another machine with what was written, and what keeps
// it from being made is said where one writes.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import type { CentralStatus, VaultMinted } from "../src/lib/protocol.ts";
import type { Session, Workspace, Worktree } from "../src/lib/types.ts";
import { addRemote, installFakeOpencode, launchCrew, messageField, MOD, nodeOf, remoteRequest, waitFor, wordsOf, type Crew, type RemoteDaemon } from "./harness.ts";
import { shotOf } from "./pictures.ts";
import { goToMachine } from "./terminals.ts";

let crew: Crew;

const sidebar = () => crew.window.getByRole("complementary", { name: "Sidebar" });
const page = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const form = () => page().getByRole("form", { name: "Message" });
const field = () => messageField(page());
const title = () => page().getByRole("heading", { name: "What’s next?" });
const tray = (name: RegExp) => page().getByRole("button", { name });
const option = (name: string) => crew.window.getByRole("menuitemradio", { name });
const tabs = () =>
  crew.window
    .getByRole("tablist", { name: "Tabs", exact: true })
    .getByRole("tab")
    .evaluateAll((all: HTMLElement[]) => all.map((tab) => (tab.ariaSelected === "true" ? `[${tab.title}]` : tab.title)).join(" "));
const tabsAre = (said: string) => waitFor(async () => (await tabs()) === said, { message: `the tabs are "${said}"` });
const hasKeys = () => waitFor(() => field().evaluate((area) => area === document.activeElement), { message: "the field has the keys" });
const reads = (text: string) => waitFor(async () => (await wordsOf(field())) === text, { message: `the field reads "${text}"` });
const listed = (name: string) => sidebar().getByRole("button", { name, exact: true });
const press = (keys: string) => crew.window.keyboard.press(keys);
const said = (text: string | RegExp) => page().getByRole("log", { name: "Conversation" }).getByText(text).first();
/** Where the composer is, whatever is moving it: a hidden window draws no frames, and there what moves stays where it starts. */
const place = () => page().locator(".chat-foot").evaluate((foot: HTMLElement) => ({ left: foot.offsetLeft, width: foot.offsetWidth, top: foot.offsetTop }));
/** The session of the tab the window shows. */
const shownId = () => crew.window.evaluate(() => document.querySelector(".win-main [data-tab]:has([aria-selected=true])")!.getAttribute("data-tab")!.replace("session:", ""));
/** It is the middle's new tab, and no session yet. */
const waits = () => waitFor(async () => (await shownId()) === "new", { message: "nobody wrote in it" });

async function fromMenu() {
  await sidebar().getByRole("button", { name: "New", exact: true }).click();
  await crew.window.getByRole("menuitem", { name: "New tab" }).click();
}

/** What is asked of a machine's own crewd, and of the workspace there. */
type There = { request: <T>(method: string, params?: object) => Promise<T>; workspaceId: string; repo: string };

/** The same wherever the workspace is. */
function works(there: () => There) {
  const all = () => there().request<Session[]>("session_list", { workspaceId: there().workspaceId });
  const countIs = (count: number) => waitFor(async () => (await all()).length === count, { message: `its machine has ${count}` });
  const row = async (id: string) => (await all()).find((one) => one.id === id)!;
  /** Its id, once it is the one its machine gave it. */
  const madeId = () => waitFor(async () => (await row(await shownId()))?.id, { message: "it is made" });
  /** Here nobody names a session by what is said in it. */
  const name = async (called: string) => {
    await there().request("session_rename", { id: await madeId(), name: called });
    // An older crewd tells nobody.
    await crew.reload();
    await listed(called).waitFor();
  };

  test("it opens at once with the keys in its field, and is nowhere else until something is said in it", async () => {
    await fromMenu();
    await hasKeys();
    await waits();
    await countIs(0);
    await field().pressSequentially("hello there");
    await title().waitFor();
    await tabsAre("[New tab]");
    await hasKeys();
    await countIs(1);
    await reads("hello there");
    assert.equal(await listed("New session").count(), 0);
    await press(`${MOD}+k`);
    const search = crew.window.getByRole("dialog", { name: "Search" });
    await search.getByRole("combobox").fill("new session");
    await search.getByRole("option", { name: "New tab", exact: true }).waitFor();
    assert.equal(await search.getByRole("option", { name: "New session", exact: true }).count(), 0, "it is not found yet");
    await press("Escape");
    await press("Escape");
    await search.waitFor({ state: "detached" });
    await hasKeys();

    // The same composer goes to the foot, with the keys, and the words are there once.
    await field().evaluate((area) => Object.assign(area, { same: true }));
    const middle = await place();
    await press("Enter");
    await said("hello there").waitFor();
    assert.equal(await page().locator('[data-by="me"] .talk-fill').count(), 1);
    assert.equal(await title().count(), 0);
    await said(/Reply 1/).waitFor();
    assert.ok(await field().evaluate((area) => (area as unknown as { same?: boolean }).same && area === document.activeElement));
    const foot = await place();
    assert.deepEqual([foot.left, foot.width], [middle.left, middle.width]);
    assert.ok(foot.top > middle.top + 100);
    // The provider gave it no name: it goes by what was said first.
    await listed("hello there").waitFor();
    assert.equal(await listed("New session").count(), 0);
    await name("Greeting");
  });

  test("asked for again it is the empty one there is, and another once that one has something written", async () => {
    await press(`${MOD}+n`);
    await hasKeys();
    await press(`${MOD}+t`);
    await field().evaluate((area: HTMLElement) => area.blur());
    await fromMenu();
    await hasKeys();
    await tabsAre("Greeting [New tab]");
    await countIs(1);
    await field().fill("kept words");
    const first = await madeId();
    await countIs(2);
    // The strip's own button is another way to it.
    await crew.window.locator(".win-main").getByRole("button", { name: "New tab", exact: true }).click();
    await tabsAre("Greeting New tab [New tab]");
    await reads("");
    await waits();
    await field().fill("x");
    await countIs(3);
    assert.notEqual(await madeId(), first);
    // With its words taken out it is the empty one again.
    await field().fill("");
    await press(`${MOD}+n`);
    await tabsAre("Greeting New tab [New tab]");
  });

  test("closed with nothing sent no session stays, and the words are there when its tab is opened again", async () => {
    await press(`${MOD}+w`);
    await countIs(2);
    await reads("kept words");
    await press(`${MOD}+w`);
    await countIs(1);
    assert.equal(await listed("New session").count(), 0);
    await press(`${MOD}+Shift+T`);
    await reads("kept words");
    await countIs(2);
    await field().fill(" ");
    await press(`${MOD}+w`);
    await countIs(1);
    assert.equal(await listed("New session").count(), 0);
  });

  test("it moves to a new worktree with what is written, and says where it works from then on", async () => {
    await press(`${MOD}+n`);
    await field().pressSequentially("!pwd");
    await countIs(2);
    const before = await madeId();
    await field().evaluate((area) => Object.assign(area, { same: true }));
    await tray(/^Folder: Main folder/).click();
    await option("Main folder").waitFor();
    assert.equal(await crew.window.getByRole("menuitemradio").count(), 1);
    await crew.window.getByRole("menuitem", { name: "New worktree" }).click();
    const branch = crew.window.getByRole("textbox", { name: "Branch name" });
    await branch.pressSequentially("no..good");
    await press("Enter");
    await crew.window.getByRole("alert").getByText(/valid branch name/).waitFor();
    await branch.fill("");
    // Its letters look for no line of a menu, and the spaces are no part of a branch.
    await branch.pressSequentially("New look");
    await press("Enter");
    await tray(/^Folder: New-look/).waitFor();
    await hasKeys();
    await reads("!pwd");
    assert.ok(await field().evaluate((area) => (area as unknown as { same?: boolean }).same), "nothing of the page is drawn anew");
    await tabsAre("Greeting [New tab]");
    await waitFor(async () => (await all()).length === 2 && !(await all()).some((one) => one.id === before), { message: "the first one is gone" });
    const { path: folder } = (await there().request<Worktree[]>("worktree_list", { path: there().repo })).find((tree) => tree.branch === "New-look")!;
    assert.equal((await row(await madeId())).worktree, folder);

    await press("Enter");
    await said(/Reply 1/).waitFor();
    await page().getByText("New-look", { exact: true }).waitFor();
    assert.equal(await tray(/^Folder:/).count(), 0);
    await name("Look");
  });

  test("a worktree is removed where they are made, saying what is unsaved in it, and what was being written stays", async () => {
    const remove = () => crew.window.getByRole("menuitem", { name: "Remove worktree" });
    const trees = async () => (await there().request<Worktree[]>("worktree_list", { path: there().repo })).map((tree) => tree.branch);
    await press(`${MOD}+n`);
    await tray(/^Folder: /).click();
    await crew.window.getByRole("menuitem", { name: "New worktree" }).click();
    await crew.window.getByRole("textbox", { name: "Branch name" }).pressSequentially("spare");
    await press("Enter");
    await tray(/^Folder: spare/).waitFor();
    await field().fill("keep this");
    const { path: folder } = (await there().request<Worktree[]>("worktree_list", { path: there().repo })).find((tree) => tree.branch === "spare")!;

    await tray(/^Folder: spare/).click();
    await remove().click();
    // There are two: it asks which.
    await crew.window.getByRole("menuitem", { name: "spare" }).click();
    await crew.window.getByText("Remove spare?").waitFor();
    // Written once it was asked: nothing goes that was not told.
    await writeFile(path.join(folder, "late.txt"), "written since\n");
    await crew.window.getByRole("menuitem", { name: "Remove", exact: true }).click();
    await crew.window.getByText("It changed a moment ago").waitFor();
    await crew.window.getByText("1 unsaved change in it will be deleted. Its branch stays.").waitFor();
    await shotOf(crew.window, "worktree-remove");
    assert.ok((await trees()).includes("spare"));
    await crew.window.getByRole("menuitem", { name: "Remove", exact: true }).click();
    await tray(/^Folder: Main folder/).waitFor();
    await waitFor(async () => !(await trees()).includes("spare"), { message: "it is gone" });
    assert.ok((await trees()).includes("New-look"), "and only that one");
    await reads("keep this");
    await field().fill("");
    await press(`${MOD}+w`);
  });

  test("it starts with the model picked last, and never with another's full access", async () => {
    await press(`${MOD}+n`);
    await form().getByRole("button", { name: /^Model:/ }).click();
    await crew.window.getByRole("combobox", { name: "Search models" }).fill("sonnet");
    await press("Enter");
    await form().getByRole("button", { name: /^Permissions/ }).click();
    await option("Full access").click();
    // Picked before there is a session: it is made with it.
    await waits();
    await field().fill("one");
    await waitFor(async () => (await row(await madeId())).autonomy === "full", { message: "at once" });
    const { model } = await row(await madeId());
    assert.match(model, /sonnet/);
    await press("Enter");
    await said(/Reply 1/).waitFor();
    await name("Picked");
    await press(`${MOD}+n`);
    await waits();
    await field().fill("x");
    const { model: next, autonomy } = await row(await madeId());
    assert.deepEqual([next, autonomy], [model, "auto"]);
    await field().fill("");
    await press(`${MOD}+w`);
  });

  test("sent and closed at once it stays, under its first words", async () => {
    await press(`${MOD}+n`);
    await hasKeys();
    await field().fill("**Ship** the footer quiet");
    await press("Enter");
    await press(`${MOD}+w`);
    await listed("Ship the footer quiet").waitFor();
    assert.ok((await all()).some((one) => one.name === "Ship the footer quiet"), "its machine says so too");
    assert.equal(await listed("New session").count(), 0);
  });
}

describe("here", () => {
  before(async () => {
    crew = await launchCrew();
    crew.window.setDefaultTimeout(15_000);
  });
  after(() => crew?.close());
  works(() => ({ request: crew.request, workspaceId: crew.workspaces[0]!.id, repo: crew.workspaces[0]!.path }));

  test("it starts with the permissions chosen for every session, and with an agent that is there", async () => {
    const last = async (provider: string, model: string) => {
      await crew.request("settings_set", { key: "providers:last-picked", value: provider, scope: "global" });
      await crew.request("settings_set", { key: "providers:last", value: JSON.stringify({ [provider]: { provider, model, effort: "", access: "auto" } }), scope: "global" });
      // It has heard of them then.
      await crew.reload();
    };
    await installFakeOpencode(crew);
    await crew.request("settings_set", { key: "sessions:access", value: "full", scope: "global" });
    await last("opencode", "");
    await press(`${MOD}+n`);
    await form().getByRole("button", { name: "Permissions: Full access" }).waitFor();
    await field().fill("x");
    await waitFor(async () => (await crew.request<Session | null>("session_get", { id: await shownId() }))?.provider === "opencode", { message: "the one picked last" });
    await field().fill("");
    await press(`${MOD}+w`);
    await last("codex", "gpt-6-luna");
    await press(`${MOD}+n`);
    await form().getByRole("button", { name: /^Model: Claude/ }).waitFor();
    await press(`${MOD}+w`);
  });

  test("the palette goes to the one that is open", async () => {
    await press(`${MOD}+t`);
    const strip = await tabs();
    await press(`${MOD}+k`);
    const search = crew.window.getByRole("dialog", { name: "Search" });
    await search.getByRole("combobox").fill("new session");
    await search.getByRole("option", { name: "New tab", exact: true }).waitFor();
    await press("Enter");
    await title().waitFor();
    await hasKeys();
    assert.equal(await tabs(), strip);
  });

  test("a window that comes back finds the one whose words were taken out, though crewd swept it as it started", async () => {
    await field().fill("x");
    await waitFor(async () => Boolean(await crew.request<Session | null>("session_get", { id: await shownId() })), { message: "it is made" });
    await field().fill("");
    const before = await shownId();
    const strip = await tabs();
    const errors: string[] = [];
    crew = await crew.restart();
    crew.window.on("pageerror", (error) => errors.push(error.message));
    await title().waitFor();
    await waitFor(async () => (await shownId()) !== before && (await crew.request<Session | null>("session_get", { id: await shownId() })) !== null, { message: "another took its place" });
    assert.equal(await tabs(), strip);
    assert.equal(await page().getByRole("alert").count(), 0);
    await field().fill("still works");
    await press("Enter");
    await said(/Reply 1/).waitFor();
    assert.deepEqual(errors, []);
  });

  test("with reduced motion the composer is at the foot at once", async () => {
    await crew.window.emulateMedia({ reducedMotion: "reduce" });
    await press(`${MOD}+n`);
    await field().fill("calm");
    await press("Enter");
    await said("calm").waitFor();
    assert.equal(await page().locator(".chat-foot").evaluate((foot) => foot.getAnimations().length), 0);
    await crew.window.emulateMedia({ reducedMotion: null });
  });
});

describe("on another machine, 60 ms away", () => {
  let remote: RemoteDaemon;
  let workspace: Workspace;
  let repo: string;
  before(async () => {
    crew = await launchCrew();
    crew.window.setDefaultTimeout(15_000);
    remote = await addRemote(crew, "devbox", { latencyMs: 60 });
    repo = await crew.makeRepo("api");
    workspace = await goToMachine(crew, remote, repo, "api");
  });
  after(async () => {
    await remote?.stop();
    await crew?.close();
  });
  works(() => ({ request: (method, params) => remoteRequest(remote, method, params), workspaceId: workspace.id, repo }));

  test("with its machine off it says so, keeps the words, and is sent once it can be made", async () => {
    remote.link(false);
    await page().getByText("devbox is off").waitFor({ timeout: 20_000 });
    await press(`${MOD}+n`);
    await field().pressSequentially("say it later");
    await page().getByRole("alert").getByText("devbox is off").waitFor();
    await title().waitFor();
    await page().getByRole("alert").getByRole("button", { name: "Try again" }).click();
    await page().getByRole("alert").getByText("devbox is off").waitFor();
    // It is also made by itself, as soon as its machine is back.
    remote.link(true);
    await waitFor(async () => (await page().getByRole("alert").count()) === 0, { message: "it was made", timeout: 20_000 });
    await reads("say it later");
    await field().press("Enter");
    await said(/Reply 1/).waitFor();
  });

  test("what is written in one outlives its machine's crewd, which sweeps it", async () => {
    await press(`${MOD}+n`);
    await field().fill("not lost");
    const known = async () => (await remoteRequest<Session[]>(remote, "session_list", { workspaceId: workspace.id })).map(({ id }) => id);
    await waitFor(async () => (await known()).includes(await shownId()), { message: "it is made" });
    const before = await shownId();
    await remote.stop();
    await remote.start();
    await waitFor(async () => (await shownId()) !== before && (await known()).includes(await shownId()), { message: "another took its place", timeout: 30_000 });
    await reads("not lost");
    await title().waitFor();
  });
});

describe("in a workspace on two machines", () => {
  let studio: RemoteDaemon;
  let made: Workspace;
  const here = () => crew.request<Session[]>("session_list", { workspaceId: made.id });
  const there = () => remoteRequest<Session[]>(studio, "session_list", { workspaceId: made.id });
  before(async () => {
    crew = await launchCrew();
    crew.window.setDefaultTimeout(15_000);
    studio = await addRemote(crew, "studio", { direct: true });
    const { token } = await crew.request<VaultMinted>("vault_mint", { name: "studio" });
    const { host } = new URL(await crew.window.evaluate(() => window.crewHost!.daemonInfo().then(({ url }) => url)));
    await remoteRequest(studio, "vault_join", { address: host, token, vaultName: "this one" });
    await waitFor(async () => (await remoteRequest<CentralStatus>(studio, "central_status")).central !== null, { message: "studio follows this one's list", timeout: 20_000 });
    made = await crew.request<Workspace>("central_workspace_create", { name: "Launch", repos: [], machines: [await nodeOf(crew), await nodeOf(crew, studio)] });
    await waitFor(async () => (await remoteRequest<Workspace[]>(studio, "workspace_list")).find((one) => one.id === made.id)?.path, { message: "studio has it", timeout: 20_000 });
    await waitFor(async () => (await crew.request<Workspace[]>("workspace_list")).find((one) => one.id === made.id)?.path, { message: "and so has this one" });
    await crew.request("active_workspace_set", { id: made.id });
    await crew.reload();
  });
  after(async () => {
    await studio?.stop();
    await crew?.close();
  });

  test("it goes to the other with what is written and attached, and the next one starts there", async () => {
    await press(`${MOD}+n`);
    await field().fill("read it");
    await waitFor(async () => (await here()).length === 1, { message: "it is here" });
    assert.equal(await tray(/^Folder/).count(), 0, "with no repository there is no folder to choose");
    const file = path.join(crew.root, "plan.md");
    await writeFile(file, "# plan\n");
    await form().locator("input[type=file]").setInputFiles(file);
    await form().getByRole("listitem", { name: "" }).filter({ hasText: "plan.md" }).waitFor();
    await tray(/^Machine: /).click();
    await option("studio").click();
    await tray(/^Machine: studio/).waitFor();
    await hasKeys();
    await waitFor(async () => (await there()).length === 1 && (await here()).length === 0, { message: "it is there, and not here" });
    await reads("read it");
    await waitFor(async () => (await form().getByRole("progressbar").count()) === 0, { message: "the file went too" });
    const id = await shownId();
    await press("Enter");
    await said(/Reply 1/).waitFor();
    const { blocks } = await remoteRequest<{ blocks: { role: string; files?: { name: string; path: string }[] }[] }>(studio, "transcript_tail", { sessionId: id, limit: 10 });
    const [sent] = blocks.find((block) => block.role === "user")!.files!;
    assert.equal(sent!.name, "plan.md");
    assert.ok(sent!.path.startsWith(studio.dataDir), sent!.path);
    assert.equal(await readFile(sent!.path, "utf8"), "# plan\n");
    assert.equal(await tray(/^Machine: /).count(), 0, "from here on it is only said");
    await press(`${MOD}+n`);
    await tray(/^Machine: studio/).waitFor();
  });

  test("one that is off is there, and says so", async () => {
    await tray(/^Machine: /).click();
    await crew.window.getByRole("menuitemradio").filter({ hasNotText: "studio" }).click();
    await tray(/^Machine: (?!studio)/).waitFor();
    assert.equal((await here()).length, 0, "nobody wrote in it");
    await studio.stop();
    await waitFor(
      async () => {
        await tray(/^Machine: /).click();
        const off = await crew.window.getByRole("menuitemradio", { name: /studio\s*Off/ }).getAttribute("aria-disabled");
        await press("Escape");
        return off === "true";
      },
      { message: "it says it is off", timeout: 20_000, interval: 500 },
    );
    await studio.start();
  });
});

