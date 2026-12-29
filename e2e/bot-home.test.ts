// A bot's settings, over the window, against the real daemon, here and on another machine: the ways to them and out, who it is, what it runs with,
// what it remembers, and the ways to what it made and does by itself.
import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import type { BotRules, Rule, ScheduledRoutine } from "../src/lib/protocol.ts";
import type { Session, Workspace } from "../src/lib/types.ts";
import { agentAtWork, type Agent } from "./agents.ts";
import { addRemote, launchCrew, MOD, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";
import { shotOf } from "./pictures.ts";
import { goToMachine } from "./terminals.ts";

let crew: Crew;

const sidebar = () => crew.window.getByRole("complementary", { name: "Sidebar" });
const middle = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const page = (name: string) => crew.window.getByRole("region", { name, exact: true });
const settings = (name = "Ada") => crew.window.getByRole("dialog", { name: `${name}, settings`, exact: true });
const button = (name: string | RegExp, within = settings()) => within.getByRole("button", { name, exact: true });
const field = (name: string) => settings().getByRole("textbox", { name, exact: true });
const group = (name: string) => settings().getByRole("region", { name, exact: true });
const message = () => crew.window.getByRole("form", { name: "Message" }).getByRole("textbox", { name: "Message" });
const press = (keys: string) => crew.window.keyboard.press(keys);
const type = (words: string) => crew.window.keyboard.type(words);
const hasKeys = (field: ReturnType<typeof message>) => waitFor(() => field.evaluate((held) => held === document.activeElement), { message: "it has the keys" });
/** From its face over the chat. */
async function open() {
  await middle().getByRole("button", { name: "Profile" }).click();
  await settings().waitFor();
}
async function openMemory() {
  await open();
  await button(/^Memory/).click();
  await page("Memory").waitFor();
}
/** Out of all of it, a step at a time. */
async function shut() {
  const over = crew.window.locator("[role=dialog][data-open]");
  for (let at = 0; at < 4 && (await over.count()); at++) {
    await press("Escape");
    await crew.window.waitForTimeout(200);
  }
  // Out of sight, the window is slow to see it go.
  await settings().waitFor({ state: "detached" });
}

type There = { on: Exclude<NonNullable<Parameters<typeof agentAtWork>[1]>["on"], undefined> | undefined; request: <T>(method: string, params?: object) => Promise<T>; workspaceId: string };

function works(there: () => There) {
  let ada: Agent;
  const id = () => ada.session.id;
  const rules = async () => (await there().request<BotRules>("bot_rules_get", { id: id() })).rules;
  const row = async () => (await there().request<Session[]>("session_list", { workspaceId: there().workspaceId })).find((one) => one.id === id());
  /** Its machine has it so. */
  const kept = (is: (all: Rule[]) => boolean, message: string) => waitFor(async () => is(await rules()), { message });

  before(async () => {
    const { on } = there();
    ada = await agentAtWork(crew, { name: "Ada", shown: true, ...(on && { on }) });
  });

  // One that failed leaves nothing open over the next.
  afterEach(async () => {
    for (let at = 0; at < 4 && (await crew.window.locator("[aria-modal][data-open]").count()); at++) {
      const discard = crew.window.getByRole("button", { name: "Discard" });
      await ((await discard.count()) ? discard.click() : press("Escape"));
      await crew.window.waitForTimeout(200);
    }
  });

  test("its face over the chat opens them, and there is a way out by its button, Escape and the keys that close", async () => {
    await open();
    await settings().getByRole("heading", { name: "Ada" }).waitFor();
    for (const label of ["Name", "Model", "Permissions"]) await settings().getByText(label, { exact: true }).waitFor();
    for (const label of ["Machine", "Connectors"]) assert.equal(await settings().getByText(label, { exact: true }).count(), 0, "it is on the one there is, and those are its workspace's");
    assert.equal(await button("Message").count(), 0, "its chat is the one open");
    assert.equal(await settings().getByRole("textbox", { name: "Instructions" }).count(), 0, "what it is for is for the agents");
    await button("Close").click();
    await settings().waitFor({ state: "detached" });
    for (const key of ["Escape", `${MOD}+w`]) {
      await open();
      await press(key);
      await settings().waitFor({ state: "detached" });
    }
    await crew.window.getByRole("tab", { name: "Ada" }).waitFor();
  });

  test("its name is saved by Enter or on the way out, and one that is taken is not", async () => {
    await there().request("session_create", { workspaceId: there().workspaceId, kind: "bot", name: "Bea", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
    await sidebar().getByRole("button", { name: "Bea", exact: true }).waitFor();
    await open();
    await field("Name").fill("bea");
    await press("Enter");
    await settings().getByText("There is already a bot with that name").waitFor();
    assert.equal((await row())?.name, "Ada");
    // Escape lets go of what is typed first.
    await field("Name").press("Escape");
    assert.equal(await field("Name").inputValue(), "Ada");
    await field("Name").fill("Adela");
    await press("Enter");
    await settings("Adela").waitFor();
    await waitFor(async () => (await row())?.name === "Adela", { message: "its machine has it" });
    await settings("Adela").getByRole("textbox", { name: "Name" }).fill("Ada");
    await settings("Adela").getByRole("button", { name: "Pin to top" }).focus();
    await settings().waitFor();
    await waitFor(async () => (await row())?.name === "Ada", { message: "and back, by leaving the field" });
    await shut();
  });

  test("another face, and its place at the top", async () => {
    await open();
    const drawn = () => settings().locator("[data-big-face]").getAttribute("data-face");
    const before = await drawn();
    await button("Edit face").click();
    await settings().getByRole("radiogroup", { name: "Part" }).getByRole("radio", { name: "Color" }).click();
    await settings().locator("[role=radiogroup][aria-label=Color] [role=radio][aria-checked=false]").first().click();
    await waitFor(async () => (await drawn()) !== before, { message: "it has it" });
    await button("Reset").click();
    await waitFor(async () => (await drawn()) === before, { message: "and the one it had" });
    await press("Escape");
    await button("Edit face").waitFor();
    await button("Pin to top").click();
    await button("Unpin").click();
    await button("Pin to top").waitFor();
    await shut();
  });

  test("a new one offers ways to begin, and what is typed is asked about", async () => {
    await openMemory();
    await button("What you are working on").click();
    await hasKeys(field("New memory"));
    assert.equal(await field("New memory").inputValue(), "I am working on ");
    await type("a kiln");
    await press("Escape");
    const ask = crew.window.getByRole("button", { name: "Keep editing" });
    await ask.click();
    assert.equal(await field("New memory").inputValue(), "I am working on a kiln");
    await crew.reload();
    await waitFor(async () => (await field("New memory").inputValue().catch(() => "")) === "I am working on a kiln", { message: "it is there after a reload" });
    await field("New memory").press("Escape");
    await crew.window.getByRole("button", { name: "Discard" }).click();
    await button("What you are working on").waitFor();
    assert.deepEqual(await rules(), []);
    // Escape goes back before it closes.
    await press("Escape");
    await button(/^Memory/).waitFor();
    await shut();
  });

  test("what it remembers is added, corrected, kept and forgotten", async () => {
    await openMemory();
    await button("Add to its memory").click();
    await type("Prices end in zero");
    await press("Enter");
    const mine = group("From you");
    await button("Prices end in zero", mine).waitFor();
    await kept(([one]) => one?.body === "Prices end in zero" && one.origin === "user", "it is the person's");

    const said = await ada.tool("memory", { action: "add", origin: "learned", content: "Bowls sell out after a fair" });
    assert.ok(said.ok, said.text);
    await button("Bowls sell out after a fair", group("Learned")).click();
    await type(", always");
    await press("Enter");
    await button("Bowls sell out after a fair, always").waitFor();
    await hasKeys(button("Bowls sell out after a fair, always"));
    await kept((all) => all.some(({ body }) => body === "Bowls sell out after a fair, always"), "it is right");

    assert.ok((await ada.tool("memory", { action: "add", origin: "learned", content: "Marta packs on Tuesdays" })).ok);
    await button("Marta packs on Tuesdays").click();
    await button("Always keep").click();
    await button("Marta packs on Tuesdays", mine).waitFor();
    await kept((all) => all.find(({ body }) => body === "Marta packs on Tuesdays")?.origin === "user", "it is the person's now");

    await button("Prices end in zero").click();
    await button("Forget").click();
    const ask = crew.window.getByRole("dialog", { name: "Forget this?" });
    // Escape closes only what is over it.
    await press("Escape");
    await ask.waitFor({ state: "detached" });
    await field("Memory").waitFor();
    assert.equal((await rules()).length, 3);
    await button("Forget").click();
    await ask.getByRole("button", { name: "Forget" }).click();
    await button("Prices end in zero").waitFor({ state: "detached" });
    await kept((all) => all.every(({ body }) => body !== "Prices end in zero"), "it is forgotten");
    await shut();
  });

  test("many are searched, and how many is said on the way in", async () => {
    const add = Array.from({ length: 24 }, (_, at) => `The ${at % 2 ? "kiln" : "café"} note ${at + 1}`);
    await there().request("bot_rules_save", { id: id(), add, edit: [], remove: [] });
    await open();
    await button("Memory, 26").click();
    await button("The café note 1").waitFor();
    const search = field("Search its memory");
    await search.fill("CAFE 2");
    await waitFor(async () => (await page("Memory").getByRole("listitem").count()) === 2, { message: "only 21 and 23 have both" });
    await search.fill("zebra");
    await settings().getByText("Nothing found").waitFor();
    await press("Escape");
    assert.equal(await search.inputValue(), "");
    await button("Back to Ada").click();
    await hasKeys(button("Memory, 26"));
    await shut();
  });

  test("its permissions are changed from here, and the chat has them", async () => {
    await open();
    await button("Permissions: Full").click();
    await crew.window.getByRole("menuitemradio", { name: "Auto" }).click();
    await button("Permissions: Auto").waitFor();
    await waitFor(async () => (await row())?.autonomy === "auto", { message: "its machine has them" });
    // Escape closes the menu alone.
    await crew.window.getByRole("menu").waitFor({ state: "detached" });
    await button("Permissions: Auto").click();
    await crew.window.getByRole("menu").waitFor();
    await press("Escape");
    await crew.window.getByRole("menu").waitFor({ state: "detached" });
    assert.equal(await crew.window.locator("[role=dialog][data-open]").count(), 1);
    await shut();
    await middle().getByRole("button", { name: "Permissions: Auto" }).waitFor();
  });

  test("its Library is one press away", async () => {
    await open();
    await button("Library").click();
    await settings().waitFor({ state: "detached" });
    await page("Ada").waitFor();
    await sidebar().getByRole("button", { name: "Ada", exact: true }).click();
    await crew.window.getByRole("tab", { name: "Ada" }).waitFor();
  });

  test("its routines are made, read and changed inside, and no tab is opened", async () => {
    const tabs = () => crew.window.getByRole("tab").allTextContents();
    const routines = async () => (await there().request<ScheduledRoutine[]>("routine_list")).map(({ routine }) => routine);
    const before = await tabs();
    await open();
    await button("Routines, 0").click();
    await settings().getByText("No routines yet").waitFor();
    await button("New routine").click();
    await hasKeys(field("Name"));
    await type("Stock check");
    // What is typed is asked about, and stays.
    await press("Escape");
    await crew.window.getByRole("button", { name: "Keep editing" }).click();
    assert.equal(await field("Name").inputValue(), "Stock check");
    await field("Instructions").fill("Count the bowls");
    await button("Save").click();
    await button("Run now").waitFor();
    await waitFor(async () => (await routines()).some((one) => one.name === "Stock check" && one.sessionId === id()), { message: "it is this bot's" });

    await field("Instructions").fill("Count the bowls and the cups");
    await button("Save").click();
    await waitFor(async () => (await routines())[0]?.prompt === "Count the bowls and the cups", { message: "it is changed" });
    await button("Back to Routines").click();
    await hasKeys(button("Stock check"));
    await button("Stock check").click();
    await button("Run now").waitFor();
    // A step at a time, each to what it came from.
    await press("Escape");
    await hasKeys(button("Stock check"));
    await press("Escape");
    await hasKeys(button("Routines, 1"));
    await shut();
    assert.deepEqual(await tabs(), before);
  });

  test("they are found from the sidebar and the palette", async () => {
    await sidebar().getByRole("button", { name: "Bea", exact: true }).click({ button: "right" });
    await crew.window.getByRole("menuitem", { name: "Profile" }).click();
    await settings("Bea").waitFor();
    await press("Escape");
    await settings("Bea").waitFor({ state: "detached" });
    await sidebar().getByRole("button", { name: "Bea", exact: true }).click({ button: "right" });
    await crew.window.getByRole("menuitem", { name: "Profile" }).click();
    // Its chat is not in sight, so there is a way to it.
    await button("Message", settings("Bea")).click();
    await settings("Bea").waitFor({ state: "detached" });
    await crew.window.getByRole("tab", { name: "Bea" }).waitFor();
    await hasKeys(message());
    // The palette has that of the chat one is in.
    await press(`${MOD}+k`);
    await crew.window.getByRole("option", { name: "Profile of Bea" }).click();
    await settings("Bea").waitFor();
  });

  test("deleted from there, once it is asked", async () => {
    await sidebar().getByRole("button", { name: "Bea", exact: true }).click({ button: "right" });
    await crew.window.getByRole("menuitem", { name: "Profile" }).click();
    await button("Delete", settings("Bea")).click();
    const ask = crew.window.getByRole("dialog", { name: "Delete Bea?" });
    await press("Escape");
    await ask.waitFor({ state: "detached" });
    await button("Delete", settings("Bea")).click();
    await ask.getByRole("button", { name: "Delete" }).click();
    await settings("Bea").waitFor({ state: "detached" });
    await sidebar().getByRole("button", { name: "Bea", exact: true }).waitFor({ state: "detached" });
  });
}

describe("here", () => {
  before(async () => {
    crew = await launchCrew();
    crew.window.setDefaultTimeout(15_000);
  });
  after(() => crew?.close());
  works(() => ({ on: undefined, request: crew.request, workspaceId: crew.workspaces[0]!.id }));
});

describe("on another machine, 60 ms away", () => {
  let remote: RemoteDaemon;
  let workspace: Workspace;
  // An older crewd is told where a turn runs.
  const request = <T>(method: string, params?: object) => remoteRequest<T>(remote, method, method === "turn_start" ? { ...params, cwd: workspace.path } : params);
  before(async () => {
    crew = await launchCrew();
    crew.window.setDefaultTimeout(15_000);
    remote = await addRemote(crew, "devbox", { latencyMs: 60 });
    workspace = await goToMachine(crew, remote, await crew.makeRepo("api"), "api");
  });
  after(async () => {
    await remote?.stop();
    await crew?.close();
  });
  works(() => ({ on: { machine: "devbox", workspaceId: workspace.id, request }, request, workspaceId: workspace.id }));

  test("with its machine off it says so, and nothing can be changed", async () => {
    await open();
    await waitFor(() => field("Name").isEditable(), { message: "it can be changed" });
    remote.link(false);
    await settings().getByText("devbox is off").waitFor({ timeout: 20_000 });
    assert.equal(await field("Name").isEditable(), false);
    assert.ok(await button("Delete").isDisabled());
    await shotOf(crew.window, "bot-machine-off");
    // What was known of it stays.
    await button("Memory, 26").click();
    await button("The café note 23").waitFor();
    assert.ok(await button("Add to its memory").isDisabled());
    remote.link(true);
    await waitFor(() => button("Add to its memory").isEnabled(), { message: "it is back", timeout: 30_000 });
  });
});
