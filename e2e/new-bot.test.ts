// A new bot against the real daemon, here and on another machine: the page it is made in, whose tab becomes its chat, what is kept of it
// while it is typed, and what keeps it from being made. E2E_REMOTE_CREWD runs the other machine on an older crewd.
import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import type { CentralStatus, VaultMinted } from "../src/lib/protocol.ts";
import type { Session, Workspace } from "../src/lib/types.ts";
import { addRemote, holdsFor, installFakeOpencode, launchCrew, MOD, nodeOf, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";
import { goToMachine } from "./terminals.ts";

let crew: Crew;

const sidebar = () => crew.window.getByRole("complementary", { name: "Sidebar" });
const page = () => crew.window.getByRole("region", { name: "New bot" });
const name = () => page().getByRole("textbox", { name: "Name" });
const does = () => page().getByRole("textbox", { name: "What it does" });
const button = (called: string | RegExp) => page().getByRole("button", { name: called, exact: true });
/** Each has an input of its own that nobody sees, which is a radio too. */
const faces = () => page().getByRole("radiogroup", { name: "Face", includeHidden: true }).locator("[role=radio]");
const option = (called: string | RegExp) => crew.window.getByRole("menuitemradio", { name: called });
const ask = () => crew.window.getByRole("dialog", { name: "Discard this bot?" });
const chat = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const offer = () => chat().getByRole("group", { name: "Suggested replies" });
const message = () => chat().getByRole("form", { name: "Message" }).getByRole("textbox", { name: "Message" });
const press = (keys: string) => crew.window.keyboard.press(keys);
const tabs = () =>
  crew.window
    .getByRole("tablist", { name: "Tabs", exact: true })
    .getByRole("tab")
    .evaluateAll((all: HTMLElement[]) => all.map((tab) => (tab.ariaSelected === "true" ? `[${tab.title}]` : tab.title)).join(" "));
const tabsAre = (said: string) => waitFor(async () => (await tabs()) === said, { message: `the tabs are "${said}"` });
const hasKeys = (field: ReturnType<typeof name>) => waitFor(() => field.evaluate((held) => held === document.activeElement), { message: "it has the keys" });
/** The faces to choose from, as they are drawn. */
const drawn = () => faces().evaluateAll((all) => all.map((one) => one.querySelector("img")!.src));
const picked = () => faces().evaluateAll((all) => all.findIndex((one) => one.ariaChecked === "true"));
const faceIn = (bot: string) => sidebar().getByRole("button", { name: new RegExp(`^${bot}`) }).first().locator("img").getAttribute("src");

/** Its name is said, and what it does is asked. */
async function further(called: string) {
  await name().fill(called);
  await press("Enter");
  await hasKeys(does());
}

async function open() {
  await sidebar().getByRole("button", { name: "New", exact: true }).click();
  await crew.window.getByRole("menuitem", { name: "New bot" }).click();
  await hasKeys(name());
}

/** The fake answers `claude auth status` by this file, here and on the other machine. */
const signedOut = () => path.join(crew.home, "fake-claude-signed-out");

/** What is asked of a machine's own crewd, and of the workspace there. */
type There = { request: <T>(method: string, params?: object) => Promise<T>; workspaceId: string };

/** The same wherever the workspace is. `first`: what it starts with there. */
function works(there: () => There) {
  const bots = async () => (await there().request<Session[]>("session_list", { workspaceId: there().workspaceId })).filter(({ kind }) => kind === "bot");
  const made = (called: string) => waitFor(async () => (await bots()).find((bot) => bot.name === called), { message: `its machine has ${called}` });

  test("it opens with the keys in the name, goes to the one there is, and closes with nothing typed", async () => {
    await open();
    await tabsAre("[New bot]");
    assert.ok(await button("Continue").isDisabled(), "only the name is needed, and it is");
    assert.deepEqual([await does().count(), await button(/^Model/).count(), await button("Create").count()], [0, 0, 0], "nothing else is asked yet");
    assert.equal(await page().getByRole("heading", { name: "New bot" }).count(), 1);
    await press("Escape");
    await press(`${MOD}+n`);
    await tabsAre("New bot [New session]");
    await open();
    await tabsAre("[New bot] New session");
    await press(`${MOD}+w`);
    await tabsAre("[New session]");
    await press(`${MOD}+w`);
    await tabsAre("[New tab]");
  });

  test("a face is chosen with a press or the arrows, and others are dealt around it", async () => {
    await open();
    await waitFor(async () => (await faces().locator("img").count()) === 6, { message: "they are drawn" });
    const hand = await drawn();
    assert.equal(new Set(hand).size, 6);
    assert.equal(await picked(), 0);
    await faces().nth(2).click();
    assert.equal(await picked(), 2);
    await press("ArrowRight");
    await waitFor(async () => (await picked()) === 3, { message: "the next one" });
    await button("Other faces").click();
    const next = await waitFor(async () => (await drawn())[0] !== hand[0] && drawn(), { message: "others" });
    assert.equal(await picked(), 3);
    assert.deepEqual(
      next.map((face) => hand.includes(face)),
      [false, false, false, true, false, false],
    );
    // A face alone is nothing to ask about.
    await button("Cancel").click();
    await tabsAre("[New tab]");
  });

  test("its tab becomes its chat, where it speaks first, with the face, the words and all that was chosen", async () => {
    await writeFile(path.join(crew.home, "fake-claude-greeting.json"), JSON.stringify({ wait: 1200 }));
    await press(`${MOD}+n`);
    await open();
    await name().pressSequentially("Mail helper");
    await faces().nth(4).click();
    const face = (await drawn())[4];
    await name().focus();
    await press("Enter");
    await hasKeys(does());
    await does().pressSequentially("Reads my mail.\nTells me what matters.");
    // Its machine is only asked about where there is more than one.
    assert.equal(await button(/^Machine/).count(), 0);
    await button(/^Model: /).click();
    await crew.window.getByRole("combobox", { name: "Search models" }).fill("sonnet");
    await press("Enter");
    await button(/^Model: Claude Sonnet/).waitFor();
    await button("Permissions: Auto").click();
    await option("Full access").click();
    await button("Permissions: Full access").waitFor();

    // Everything it goes through: the row never has another face, and no page shows in between.
    await crew.window.evaluate(() => {
      const seen = { pages: [] as string[], rows: new Set<string>() };
      Object.assign(window, { seen });
      const look = () => {
        const at = document.querySelector(".win-main [role=tabpanel] > *");
        const now = at?.getAttribute("aria-label") ?? at?.className ?? "nothing";
        if (seen.pages.at(-1) !== now) seen.pages.push(now);
        for (const row of document.querySelectorAll(".win-side button")) {
          const src = row.textContent?.startsWith("Mail helper") && row.querySelector("img")?.src;
          if (src) seen.rows.add(decodeURIComponent(src).length.toString());
        }
        if (document.querySelector(".chat [role=status], .chat-loading")) seen.pages.push("loading");
      };
      new MutationObserver(look).observe(document.body, { childList: true, subtree: true, attributes: true });
      look();
    });
    await does().focus();
    await press(`${MOD}+Enter`);
    await tabsAre("New session [Mail helper]");
    await hasKeys(message());
    await chat().getByText("Working", { exact: true }).waitFor();
    const { pages, rows } = await crew.window.evaluate(() => {
      const { pages, rows } = (window as unknown as { seen: { pages: string[]; rows: Set<string> } }).seen;
      return { pages, rows: [...rows] };
    });
    assert.deepEqual(pages, ["New bot", "chat"]);
    assert.ok(rows.length <= 2, "awake and at rest, of one face");
    await offer().waitFor();
    assert.equal(await chat().locator('[data-by="me"]').count(), 0, "it speaks first");

    const bot = await made("Mail helper");
    assert.match(bot.model, /sonnet/);
    assert.deepEqual([bot.description, bot.autonomy, bot.notifications], ["Reads my mail.\nTells me what matters.", "full", true]);
    await waitFor(async () => (await faceIn("Mail helper")) === face, { message: "it has the face that was chosen" });
    await rm(path.join(crew.home, "fake-claude-greeting.json"));
    await crew.reload();
    await waitFor(async () => (await faceIn("Mail helper")) === face, { message: "and keeps it" });
    await press(`${MOD}+w`);
    await press(`${MOD}+w`);
    await tabsAre("[New tab]");
  });

  test("a name that is taken is said under it, however it is written, and the next one starts as a new session does", async () => {
    await open();
    await further("Another");
    await button("Permissions: Auto").waitFor();
    assert.equal(await button(/^Model: Claude Sonnet/).count(), 0, "a bot's model is its own");
    const place = () => does().evaluate((field: HTMLElement) => [field.offsetTop, field.offsetHeight]);
    const below = await place();
    await name().fill(" mail  HELPER");
    await page().getByRole("alert").getByText("There is already a bot with that name").waitFor();
    assert.deepEqual(await place(), below, "nothing moves for it");
    assert.ok(await button("Create").isDisabled());
    await press(`${MOD}+Enter`);
    await name().fill("Mail helper 2");
    assert.equal(await page().getByRole("alert").count(), 0);
    // Taken meanwhile, from somewhere else.
    await there().request("session_create", { workspaceId: there().workspaceId, kind: "bot", name: "Mail helper 2", provider: "claude", model: "", description: "", autonomy: "auto" });
    await page().getByRole("alert").getByText("There is already a bot with that name").waitFor();
    assert.equal((await bots()).length, 2);
  });

  test("what is typed stays through other tabs and a reload, and is asked about before it goes", async () => {
    await name().fill("Planner");
    // The others are put away, and come back by its face.
    assert.ok(await faces().nth(5).evaluate((one) => one.closest("[inert]") !== null));
    await button("Change its face").click();
    await faces().nth(5).click();
    await button("Change its face").click();
    await does().fill("Plans the week.");
    const hand = await drawn();
    const stays = async () => {
      await waitFor(async () => (await name().inputValue()) === "Planner" && (await does().inputValue()) === "Plans the week.", { message: "the words are there" });
      await waitFor(async () => (await picked()) === 5, { message: "and the face" });
      assert.deepEqual(await drawn(), hand);
    };
    await press(`${MOD}+n`);
    await message().waitFor();
    await press("Control+Tab");
    await stays();
    await crew.reload();
    await stays();
    await does().focus();
    await press("Escape");
    assert.equal(await ask().count(), 0);

    await button("Cancel").click();
    await ask().getByRole("button", { name: "Keep editing" }).click();
    await ask().waitFor({ state: "detached" });
    await stays();
    // Closed from another tab, it is gone to.
    await press("Control+Tab");
    await crew.window.getByRole("button", { name: "Close New bot" }).click({ force: true });
    await ask().waitFor();
    await tabsAre("[New bot] New session");
    await press("Escape");
    await ask().waitFor({ state: "detached" });
    await stays();
    await press(`${MOD}+w`);
    await ask().getByRole("button", { name: "Discard" }).click();
    await tabsAre("[New session]");
    await open();
    assert.equal(await name().inputValue(), "");
    assert.equal(await does().count(), 0);
    // Asked twice, it goes.
    await name().fill("x");
    await press(`${MOD}+w`);
    await ask().waitFor();
    await press(`${MOD}+w`);
    await press(`${MOD}+w`);
    await tabsAre("[New tab]");
  });

  test("an example is pressed and changed, and goes after one's own words", async () => {
    await open();
    await further("Helper");
    const examples = page().getByRole("group", { name: "Examples" }).getByRole("button");
    assert.ok([4, 5].includes(await examples.count()));
    await examples.nth(0).click();
    await hasKeys(does());
    const first = await does().inputValue();
    assert.ok(first.length > 20);
    await examples.nth(1).click();
    const second = await waitFor(async () => (await does().inputValue()) !== first && does().inputValue(), { message: "the other one" });
    assert.ok(!second.includes(first), "one that was left as it is gives its place");
    await does().press("End");
    await does().pressSequentially(" Only at work.");
    await examples.nth(0).click();
    await waitFor(async () => (await does().inputValue()) === `${second} Only at work.\n${first}`, { message: "what was written stays" });
    await press(`${MOD}+w`);
    await ask().getByRole("button", { name: "Discard" }).click();
    await tabsAre("[New tab]");
  });

  test("with a name and ⌘ Enter it is made", async () => {
    await open();
    await name().pressSequentially("Quick");
    await press(`${MOD}+Enter`);
    await tabsAre("[Quick]");
    await hasKeys(message());
    await offer().waitFor();
    const quick = await made("Quick");
    assert.deepEqual([quick.description, quick.autonomy], ["", "auto"]);
    await press(`${MOD}+w`);
  });

  test("with its provider signed out it says so, keeps all of it, and is made once that is put right", async () => {
    await writeFile(signedOut(), "");
    await crew.reload();
    await open();
    // crewd holds what a provider said for half a minute.
    await waitFor(() => there().request<{ account?: { signedIn: boolean | null } }[]>("provider_status", { refresh: true, providers: ["claude"] }).then(([claude]) => claude?.account?.signedIn === false), { message: "its machine knows" });
    await crew.reload();
    await name().fill("Tidy");
    // Tried from the first part, what it runs with is there to be changed.
    await press(`${MOD}+Enter`);
    await page().getByRole("alert").getByText(/^Claude is signed out on /).waitFor();
    assert.equal((await bots()).filter((bot) => bot.name === "Tidy").length, 0);
    assert.equal(await name().inputValue(), "Tidy");
    await button(/^Model: /).waitFor();
    await rm(signedOut());
    await button("Create").click();
    await tabsAre("[Tidy]");
    await offer().waitFor();
    assert.equal((await bots()).filter((bot) => bot.name === "Tidy").length, 1);
    await press(`${MOD}+w`);
  });
}

describe("here", () => {
  before(async () => {
    crew = await launchCrew({ greeting: true });
    crew.window.setDefaultTimeout(15_000);
  });
  after(() => crew?.close());
  works(() => ({ request: crew.request, workspaceId: crew.workspaces[0]!.id }));

  test("the palette opens it, in the place of an open New tab", async () => {
    await press(`${MOD}+k`);
    const search = crew.window.getByRole("dialog", { name: "Search" });
    const actions = search.getByRole("option");
    assert.deepEqual((await actions.allInnerTexts()).slice(0, 2), ["New session", "New bot"]);
    await search.getByRole("combobox").fill("new bot");
    await search.getByRole("option", { name: "New bot", exact: true }).first().waitFor();
    await press("Enter");
    await hasKeys(name());
    await tabsAre("[New bot]");
  });

  test("it works on the right side too, and with reduced motion its chat is there at once", async () => {
    await crew.window.emulateMedia({ reducedMotion: "reduce" });
    await crew.window.getByRole("tab", { name: "New bot" }).click({ button: "right" });
    await crew.window.getByRole("menuitem", { name: /right/i }).last().click();
    const right = crew.window.getByRole("tabpanel", { name: "Open tab on the right side" });
    const box = await right.getByRole("region", { name: "New bot" }).evaluate((region) => [region.scrollWidth, region.clientWidth]);
    assert.equal(box[0], box[1], "it fits");
    await further("Aside");
    assert.equal(await page().evaluate((at) => at.getAnimations({ subtree: true }).filter((one) => !(one instanceof CSSAnimation)).length), 0);
    await button("Create").click();
    await right.locator(".chat").waitFor();
    assert.equal(await right.locator(".chat").evaluate((at) => at.getAnimations({ subtree: true }).filter((one) => !(one instanceof CSSAnimation)).length), 0);
    await right.getByRole("group", { name: "Suggested replies" }).waitFor();
    await crew.window.emulateMedia({ reducedMotion: null });
  });

  test("it starts with the model picked last and the permissions of every session", async () => {
    await installFakeOpencode(crew);
    await crew.request("settings_set", { key: "sessions:access", value: "full", scope: "global" });
    await crew.request("settings_set", { key: "providers:last-picked", value: "opencode", scope: "global" });
    await crew.request("settings_set", { key: "providers:last", value: JSON.stringify({ opencode: { provider: "opencode", model: "", effort: "", access: "auto" } }), scope: "global" });
    await crew.reload();
    await open();
    await further("Regret");
    await button(/^Model: OpenCode/).waitFor();
    await button("Permissions: Full access").waitFor();
  });

  test("let go of as it is being made, it is not left behind", async () => {
    // The answer that it was made takes a while.
    await crew.window.evaluate(() => {
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        if (typeof data === "string" && data.includes('"session_create"')) return void setTimeout(() => send.call(this, data), 1000);
        send.call(this, data);
      };
    });
    await button("Create").click();
    await press(`${MOD}+w`);
    await ask().getByRole("button", { name: "Discard" }).click();
    await tabsAre("[New tab]");
    const there = async () => (await crew.request<Session[]>("session_list", { workspaceId: crew.workspaces[0]!.id })).some((bot) => bot.name === "Regret");
    await holdsFor(3000, async () => (await sidebar().getByRole("button", { name: /^Regret/ }).count()) === 0 || "it is listed", "it is on no list");
    await waitFor(async () => !(await there()), { message: "it is no more" });
  });
});

describe("on another machine, 60 ms away", () => {
  let remote: RemoteDaemon;
  let workspace: Workspace;
  before(async () => {
    crew = await launchCrew({ greeting: true });
    crew.window.setDefaultTimeout(15_000);
    remote = await addRemote(crew, "devbox", { latencyMs: 60, env: { CREW_NO_GREETING: "0" } });
    workspace = await goToMachine(crew, remote, await crew.makeRepo("api"), "api");
  });
  after(async () => {
    await remote?.stop();
    await crew?.close();
  });
  works(() => ({ request: (method, params) => remoteRequest(remote, method, params), workspaceId: workspace.id }));

  test("with its machine off it says so, keeps all of it, and is made once it is back", async () => {
    await open();
    await further("Patient");
    remote.link(false);
    await page().getByText("devbox is off").waitFor({ timeout: 20_000 });
    await button("Create").click();
    await page().getByRole("alert").getByText("devbox is off").waitFor();
    assert.equal(await name().inputValue(), "Patient");
    remote.link(true);
    await waitFor(
      async () => {
        if ((await tabs()) === "[Patient]") return true;
        await name().focus({ timeout: 500 }).catch(() => {});
        await press(`${MOD}+Enter`);
        return false;
      },
      { message: "it is made", timeout: 30_000, interval: 1000 },
    );
    await offer().waitFor();
  });
});

describe("in a workspace on two machines", () => {
  let studio: RemoteDaemon;
  let made: Workspace;
  before(async () => {
    crew = await launchCrew({ greeting: true });
    crew.window.setDefaultTimeout(15_000);
    studio = await addRemote(crew, "studio", { direct: true, env: { CREW_NO_GREETING: "0" } });
    const { token } = await crew.request<VaultMinted>("vault_mint", { name: "studio" });
    const { host } = new URL(await crew.window.evaluate(() => window.crewHost!.daemonInfo().then(({ url }) => url)));
    await remoteRequest(studio, "vault_join", { address: host, token, vaultName: "this one" });
    await waitFor(async () => (await remoteRequest<CentralStatus>(studio, "central_status")).central !== null, { message: "studio follows this one's list", timeout: 20_000 });
    made = await crew.request<Workspace>("central_workspace_create", { name: "Launch", repos: [], machines: [await nodeOf(crew), await nodeOf(crew, studio)] });
    await waitFor(async () => (await remoteRequest<Workspace[]>(studio, "workspace_list")).find((one) => one.id === made.id)?.path, { message: "studio has it", timeout: 20_000 });
    await crew.request("active_workspace_set", { id: made.id });
    await crew.reload();
  });
  after(async () => {
    await studio?.stop();
    await crew?.close();
  });

  test("its machine is chosen beside what it runs with, and it is made there", async () => {
    await open();
    await further("Far one");
    await button(/^Machine: /).click();
    await option("studio").click();
    await button("Machine: studio").waitFor();
    await button("Create").click();
    await tabsAre("[Far one]");
    await offer().waitFor();
    const there = await remoteRequest<Session[]>(studio, "session_list", { workspaceId: made.id });
    assert.deepEqual(there.map((bot) => bot.name), ["Far one"]);
    assert.equal((await crew.request<Session[]>("session_list", { workspaceId: made.id })).length, 0);
    // Where a bot was put says nothing of the next one.
    await open();
    await further("Near one");
    assert.equal(await button("Machine: studio").count(), 0);
    // A name is one's in the whole workspace, whatever machine has it.
    await name().fill("Far one");
    await page().getByRole("alert").getByText("There is already a bot with that name").waitFor();
  });
});
