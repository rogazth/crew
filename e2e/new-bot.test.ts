// A new bot against the real daemon, here and on another machine: the dialog it is made in, the chat that opens then, what is kept of it
// while it is typed, and what keeps it from being made. E2E_REMOTE_CREWD runs the other machine on an older crewd.
import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import type { CentralStatus, VaultMinted } from "../src/lib/protocol.ts";
import type { Session, Workspace } from "../src/lib/types.ts";
import { addRemote, holdsFor, installFakeOpencode, launchCrew, MOD, nodeOf, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";
import { shotOf } from "./pictures.ts";
import { goToMachine } from "./terminals.ts";

let crew: Crew;

const sidebar = () => crew.window.getByRole("complementary", { name: "Sidebar" });
const page = () => crew.window.getByRole("dialog", { name: "New bot" });
const name = () => page().getByRole("textbox", { name: "Name" });
const does = () => page().getByRole("textbox", { name: "Instructions" });
const button = (called: string | RegExp) => page().getByRole("button", { name: called, exact: true });
/** One part of its face, on the page the dialog opens for it. */
const toPart = (called: string) => page().getByRole("radiogroup", { name: "Part" }).getByRole("radio", { name: called }).click();
const part = (called: string) => page().locator(`[role=radio][aria-label="${called}"]`);
const PART_OF: Record<string, string> = { Octopus: "Shape", Cloud: "Shape", Sky: "Color", Slate: "Color", Surprise: "Expression", Sticker: "Finish" };
/** Its face, as it is drawn large. */
const drawn = () => page().locator("[data-big-face]").getAttribute("data-face");
const drawnAs = (face: string) => waitFor(async () => (await drawn()) === face, { message: `it is ${face}` });
async function chooseFace(...names: string[]) {
  await button("Edit face").click();
  for (const name of names) {
    await toPart(PART_OF[name]!);
    await part(name).click();
  }
  await press("Escape");
  await button("Edit face").waitFor();
}
const option = (called: string | RegExp) => crew.window.getByRole("menuitemradio", { name: called });
const gone = () => page().waitFor({ state: "detached" });
const chat = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const offer = () => chat().getByRole("group", { name: "Suggested replies" });
const message = () => chat().getByRole("form", { name: "Message" }).getByRole("textbox", { name: "Message" });
const press = (keys: string) => crew.window.keyboard.press(keys);
const tabs = () =>
  crew.window
    // Under the dialog too.
    .getByRole("tablist", { name: "Tabs", exact: true, includeHidden: true })
    .getByRole("tab", { includeHidden: true })
    .evaluateAll((all: HTMLElement[]) => all.map((tab) => (tab.ariaSelected === "true" ? `[${tab.title}]` : tab.title)).join(" "));
const tabsAre = (said: string) => waitFor(async () => (await tabs()) === said, { message: `the tabs are "${said}"` });
const hasKeys = (field: ReturnType<typeof name>) => waitFor(() => field.evaluate((held) => held === document.activeElement), { message: "it has the keys" });
const faceIn = (bot: string) => sidebar().getByRole("button", { name: new RegExp(`^${bot}`) }).first().locator("[data-face]").getAttribute("data-face");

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

  test("it opens over what one is doing with the keys in the name and all its fields, and closes with nothing typed", async () => {
    await open();
    await tabsAre("[New tab]");
    assert.ok(await button("Create").isDisabled(), "only the name is needed, and it is");
    assert.deepEqual([await does().count(), await button(/^Model/).count(), await button(/^Permissions/).count(), await button(/^Machine/).count()], [1, 1, 1, 0]);
    // Behind it nothing answers to the window's own keys.
    await press(`${MOD}+n`);
    await tabsAre("[New tab]");
    await press("Escape");
    await gone();
    assert.equal(await crew.window.evaluate(() => document.activeElement?.ariaLabel), "New", "the keys are back where they were");
    for (const leave of [() => press(`${MOD}+w`), () => button("Close").click(), () => crew.window.mouse.click(20, 400)]) {
      await open();
      await leave();
      await gone();
    }
    await tabsAre("[New tab]");
  });

  test("its face is made part by part, with a press or the arrows, and goes back to the one it came with", async () => {
    await open();
    const first = (await drawn())!;
    await button("Edit face").click();
    await page().getByRole("radiogroup", { name: "Part" }).waitFor();
    assert.ok(await button("Reset").isDisabled());
    await part("Ghost").click();
    await toPart("Color");
    await part("Honey").click();
    await toPart("Expression");
    await part("Firm").click();
    await toPart("Finish");
    await part("Flat").click();
    await drawnAs("bloub:shape=ghost,coat=flat,look=firm,view=auto,body=#f5b01c,eyes=#000000");
    await toPart("Shape");
    await part("Ghost").click();
    await press("ArrowRight");
    await drawnAs("bloub:shape=spark,coat=flat,look=firm,view=auto,body=#f5b01c,eyes=#000000");
    await button("Reset").click();
    await drawnAs(first);
    await press("Escape");
    await button("Edit face").waitFor();
    await hasKeys(button("Edit face"));
    // A face alone is nothing to ask about.
    await button("Cancel").click();
    await gone();
  });

  test("its chat opens, where it speaks first, with the face, the words and all that was chosen", async () => {
    await writeFile(path.join(crew.home, "fake-claude-greeting.json"), JSON.stringify({ wait: 1200 }));
    await press(`${MOD}+n`);
    await tabsAre("[New tab]");
    await open();
    await name().pressSequentially("Mail helper");
    await chooseFace("Octopus", "Sky", "Surprise", "Sticker");
    const face = await drawn();
    await name().focus();
    await press("Enter");
    await hasKeys(does());
    await does().pressSequentially("Reads my mail.\nTells me what matters.");
    await button(/^Model: /).click();
    await crew.window.getByRole("combobox", { name: "Search models" }).fill("sonnet");
    await press("Enter");
    await button(/^Model: Claude Sonnet/).waitFor();
    await button("Permissions: Auto").click();
    await option("Full").click();
    await button("Permissions: Full").waitFor();

    // Everything it goes through: the row never has another face, and its chat is whole when it shows.
    await crew.window.evaluate(() => {
      const seen = { pages: [] as string[], rows: new Set<string>() };
      Object.assign(window, { seen });
      const look = () => {
        const at = document.querySelector(".win-main [role=tabpanel] > *");
        const now = at?.getAttribute("aria-label") ?? at?.className ?? "nothing";
        if (seen.pages.at(-1) !== now) seen.pages.push(now);
        for (const row of document.querySelectorAll(".win-side button")) {
          const face = row.textContent?.startsWith("Mail helper") && row.querySelector<HTMLElement>("[data-face]")?.dataset.face;
          if (face) seen.rows.add(face);
        }
        if (document.querySelector(".chat [role=status], .chat-loading")) seen.pages.push("loading");
      };
      new MutationObserver(look).observe(document.body, { childList: true, subtree: true, attributes: true });
      look();
    });
    await does().focus();
    await press(`${MOD}+Enter`);
    await tabsAre("[Mail helper]");
    await hasKeys(message());
    await chat().getByText("Working", { exact: true }).waitFor();
    const { pages, rows } = await crew.window.evaluate(() => {
      const { pages, rows } = (window as unknown as { seen: { pages: string[]; rows: Set<string> } }).seen;
      return { pages, rows: [...rows] };
    });
    assert.deepEqual(pages.filter((one, at) => one !== pages[at - 1]), ["chat"]);
    await gone();
    assert.deepEqual(rows, [face], "of one face all along");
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

  test("a name that is taken is said, however it is written, and the next one starts as a new session does", async () => {
    await open();
    await name().fill("Another");
    await button("Permissions: Auto").waitFor();
    assert.equal(await button(/^Model: Claude Sonnet/).count(), 0, "a bot's model is its own");
    const place = () => page().evaluate((dialog) => JSON.stringify(dialog.getBoundingClientRect()));
    const before = await place();
    await name().fill(" mail  HELPER");
    await page().getByRole("alert").getByText("There is already a bot with that name").waitFor();
    assert.equal(await place(), before, "nothing moves for it");
    assert.ok(await button("Create").isDisabled());
    await press(`${MOD}+Enter`);
    await name().fill("Mail helper 2");
    assert.equal(await page().getByRole("alert").count(), 0);
    // Taken meanwhile, from somewhere else.
    await there().request("session_create", { workspaceId: there().workspaceId, kind: "bot", name: "Mail helper 2", provider: "claude", model: "", description: "", autonomy: "auto" });
    await page().getByRole("alert").getByText("There is already a bot with that name").waitFor();
    assert.equal((await bots()).length, 2);
  });

  test("what is typed stays through a reload, and goes with the dialog, with nothing asked", async () => {
    await name().fill("Planner");
    await chooseFace("Cloud", "Slate");
    await does().fill("Plans the week.");
    const face = (await drawn())!;
    const stays = async () => {
      await waitFor(async () => (await name().inputValue()) === "Planner" && (await does().inputValue()) === "Plans the week.", { message: "the words are there" });
      await drawnAs(face);
    };
    await crew.window.reload();
    await stays();
    // By Escape, by its Close, by a press outside, and by what closes a tab.
    for (const leave of [() => press("Escape"), () => button("Close").click(), () => crew.window.mouse.click(20, 400), () => press(`${MOD}+w`)]) {
      await name().fill("Planner");
      await does().fill("Plans the week.");
      await leave();
      await gone();
      assert.equal(await crew.window.getByRole("alertdialog").count(), 0);
      await open();
      assert.deepEqual([await name().inputValue(), await does().inputValue()], ["", ""]);
    }
    await press("Escape");
    await gone();
    assert.equal((await bots()).length, 2);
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
    await crew.window.reload();
    await name().fill("Tidy");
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

  test("the palette opens it", async () => {
    await press(`${MOD}+k`);
    const search = crew.window.getByRole("dialog", { name: "Search" });
    const actions = search.getByRole("option");
    await actions.first().waitFor();
    assert.deepEqual((await actions.allInnerTexts()).slice(0, 2), ["New tab", "New bot"]);
    await search.getByRole("combobox").fill("new bot");
    await search.getByRole("option", { name: "New bot", exact: true }).first().waitFor();
    await press("Enter");
    await hasKeys(name());
    await press("Escape");
    await gone();
  });

  test("with reduced motion its chat is there at once", async () => {
    await crew.window.emulateMedia({ reducedMotion: "reduce" });
    await open();
    await name().fill("Aside");
    await button("Create").click();
    await tabsAre("[Aside]");
    assert.equal(await chat().locator(".chat").evaluate((at) => at.getAnimations({ subtree: true }).filter((one) => !(one instanceof CSSAnimation)).length), 0);
    await offer().waitFor();
    await press(`${MOD}+w`);
    await crew.window.emulateMedia({ reducedMotion: null });
  });

  test("it starts with the model picked last and the permissions of every session", async () => {
    await installFakeOpencode(crew);
    await crew.request("settings_set", { key: "sessions:access", value: "full", scope: "global" });
    await crew.request("settings_set", { key: "providers:last-picked", value: "opencode", scope: "global" });
    await crew.request("settings_set", { key: "providers:last", value: JSON.stringify({ opencode: { provider: "opencode", model: "", effort: "", access: "auto" } }), scope: "global" });
    await crew.reload();
    await open();
    await name().fill("Regret");
    await button(/^Model: OpenCode/).waitFor();
    await button("Permissions: Full").waitFor();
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
    await press("Escape");
    await gone();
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
    await name().fill("Patient");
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
    await name().fill("Far one");
    await button(/^Machine: /).click();
    await option("studio").click();
    await button("Machine: studio").waitFor();
    await shotOf(crew.window, "new-bot-on-two-machines");
    await button("Create").click();
    await tabsAre("[Far one]");
    await offer().waitFor();
    const there = await remoteRequest<Session[]>(studio, "session_list", { workspaceId: made.id });
    assert.deepEqual(there.map((bot) => bot.name), ["Far one"]);
    assert.equal((await crew.request<Session[]>("session_list", { workspaceId: made.id })).length, 0);
    // From then on its settings say where it is, and it stays.
    await crew.window.getByRole("button", { name: "Profile", exact: true }).click();
    const settings = crew.window.getByRole("dialog", { name: "Far one, settings" });
    await settings.getByText("studio", { exact: true }).waitFor();
    assert.equal(await settings.getByRole("button", { name: /^Machine/ }).count(), 0);
    await shotOf(crew.window, "bot-on-two-machines");
    await press("Escape");
    await settings.waitFor({ state: "detached" });
    // Where a bot was put says nothing of the next one.
    await open();
    await name().fill("Near one");
    assert.equal(await button("Machine: studio").count(), 0);
    // A name is one's in the whole workspace, whatever machine has it.
    await name().fill("Far one");
    await page().getByRole("alert").getByText("There is already a bot with that name").waitFor();
  });
});
