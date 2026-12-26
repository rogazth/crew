// A bot's profile against the real daemon, here and on another machine: the ways to it and back, who it is, what it remembers, what went
// through its chats and what it does by itself. E2E_REMOTE_CREWD runs the other machine on an older crewd, which does not say what is in
// a library: there what is shown is made up, and says so.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import type { BotRules, Rule } from "../src/lib/protocol.ts";
import type { Session, Workspace } from "../src/lib/types.ts";
import { agentAtWork, type Agent } from "./agents.ts";
import { addRemote, launchCrew, MOD, remoteRequest, waitFor, type Crew, type RemoteDaemon } from "./harness.ts";
import { goToMachine } from "./terminals.ts";

let crew: Crew;

const sidebar = () => crew.window.getByRole("complementary", { name: "Sidebar" });
const side = (name: "Open tab" | "Open tab on the right side") => crew.window.getByRole("tabpanel", { name, exact: true });
const middle = () => side("Open tab");
const right = () => side("Open tab on the right side");
const page = (name: string) => crew.window.getByRole("region", { name, exact: true });
const profile = (name = "Ada") => page(`${name}, profile`);
const part = (name: string, within = profile()) => within.getByRole("region", { name, exact: true });
const button = (name: string | RegExp, within = profile()) => within.getByRole("button", { name, exact: true });
const message = () => crew.window.getByRole("form", { name: "Message" }).getByRole("textbox", { name: "Message" });
const press = (keys: string) => crew.window.keyboard.press(keys);
const type = (words: string) => crew.window.keyboard.type(words);
const hasKeys = (field: ReturnType<typeof message>) => waitFor(() => field.evaluate((held) => held === document.activeElement), { message: "it has the keys" });
const tabsIn = (strip: string) =>
  crew.window
    .getByRole("tablist", { name: strip, exact: true })
    .getByRole("tab")
    .evaluateAll((all: HTMLElement[]) => all.map((tab) => (tab.ariaSelected === "true" ? `[${tab.title}]` : tab.title)).join(" "));

type There = { on: Exclude<NonNullable<Parameters<typeof agentAtWork>[1]>["on"], undefined> | undefined; request: <T>(method: string, params?: object) => Promise<T>; workspaceId: string; folder: string; told: boolean };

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

  test("its face over the chat opens it beside the chat, and one press goes back", async () => {
    await middle().getByRole("button", { name: "Profile" }).click();
    await right().getByRole("region", { name: "Ada, profile" }).waitFor();
    assert.match(await tabsIn("Tabs"), /\[Ada\]/, "the chat stays where it was");
    const box = await profile().evaluate((region) => [region.scrollWidth, region.clientWidth]);
    assert.equal(box[0], box[1], "it fits");
    await button("Message").click();
    await hasKeys(message());
    // Asked for again, it is the one there is.
    await middle().getByRole("button", { name: "Profile" }).click();
    assert.equal(await profile().count(), 1);
  });

  test("a new one offers ways to begin", async () => {
    await part("Memory").getByRole("button", { name: "What you are working on" }).click();
    const field = profile().getByRole("textbox", { name: "What to remember" });
    await hasKeys(field);
    assert.equal(await field.inputValue(), "I am working on ");
    await press("Escape");
    await part("Memory").getByRole("button", { name: "What you are working on" }).waitFor();
    assert.deepEqual(await rules(), []);
  });

  test("what it does and its name are changed where they are read", async () => {
    const does = profile().getByRole("textbox", { name: "What it does" });
    await does.fill("Runs the shop.");
    await press("Escape");
    assert.equal(await does.inputValue(), "", "Escape puts it back");
    await does.fill("Runs the shop.\nAnswers its mail.");
    await does.blur();
    await waitFor(async () => (await row())?.description === "Runs the shop.\nAnswers its mail.", { message: "its machine has it" });
    await there().request("session_create", { workspaceId: there().workspaceId, kind: "bot", name: "Bea", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
    await sidebar().getByRole("button", { name: "Bea", exact: true }).waitFor();
    const name = profile().getByRole("textbox", { name: "Name" });
    await name.fill("bea");
    await press("Enter");
    await profile().getByRole("alert").getByText("There is already a bot with that name").waitFor();
    assert.equal((await row())?.name, "Ada");
    await name.fill("Adela");
    await press("Enter");
    await profile("Adela").waitFor();
    await waitFor(async () => (await row())?.name === "Adela", { message: "its machine has it" });
    await sidebar().getByRole("button", { name: "Adela", exact: true }).waitFor();
    await profile("Adela").getByRole("textbox", { name: "Name" }).fill("Ada");
    await press("Enter");
    await profile().waitFor();
  });

  test("it is told things, which are put right and forgotten, and what it learns shows by itself", async () => {
    await button("Add to its memory").click();
    await type("Prices  end in zero");
    await press("Enter");
    const mine = part("Memory").getByRole("region", { name: "From you" });
    await button("Prices end in zero", mine).waitFor();
    await kept(([one]) => one?.body === "Prices end in zero" && one.origin === "user", "it is the person's");

    const said = await ada.tool("memory", { action: "add", origin: "learned", content: "Bowls sell out after a fair" });
    assert.ok(said.ok, said.text);
    const learned = part("Memory").getByRole("region", { name: "Learned" });
    await button("Bowls sell out after a fair", learned).waitFor();

    await button("Bowls sell out after a fair", learned).click();
    await type(", always");
    await press("Enter");
    await profile().getByRole("button", { name: "Bowls sell out after a fair, always" }).waitFor();
    await hasKeys(profile().getByRole("button", { name: "Bowls sell out after a fair, always" }));
    await kept((all) => all.some(({ body }) => body === "Bowls sell out after a fair, always"), "it is right");

    assert.ok((await ada.tool("memory", { action: "add", origin: "learned", content: "Marta packs on Tuesdays" })).ok);
    await button("Marta packs on Tuesdays").click();
    await button("Always keep").click();
    await button("Marta packs on Tuesdays", mine).waitFor();
    await kept((all) => all.find(({ body }) => body === "Marta packs on Tuesdays")?.origin === "user", "it is the person's now");

    await button("Prices end in zero").click();
    await button("Forget").click();
    const ask = crew.window.getByRole("dialog", { name: "Forget this?" });
    await ask.getByRole("button", { name: "Cancel" }).click();
    await ask.waitFor({ state: "detached" });
    assert.equal((await rules()).length, 3);
    await button("Forget").click();
    await ask.getByRole("button", { name: "Forget" }).click();
    await button("Prices end in zero").waitFor({ state: "detached" });
    await kept((all) => all.every(({ body }) => body !== "Prices end in zero"), "it is forgotten");
  });

  test("many are all in their own page, where they are searched, and Escape goes back to where it was", async () => {
    const add = Array.from({ length: 24 }, (_, at) => `The ${at % 2 ? "kiln" : "café"} note ${at + 1}`);
    await there().request("bot_rules_save", { id: id(), add, edit: [], remove: [] });
    await button("See all, memory").click();
    const all = page("Ada, memory");
    await button("The café note 1", all).waitFor();
    const search = all.getByRole("textbox", { name: "Search its memory" });
    await search.fill("CAFE 2");
    await waitFor(async () => (await all.getByRole("listitem").count()) === 2, { message: "only 21 and 23 have both" });
    await search.fill("zebra");
    await all.getByText("Nothing found").waitFor();
    await press("Escape");
    assert.equal(await search.inputValue(), "");
    await press("Escape");
    await profile().waitFor();
  });

  test("its library has what went through its chats, or says that it is made up", async () => {
    const library = part("Library");
    if (!there().told) {
      await library.getByText("Preview", { exact: true }).waitFor();
      await button("Open Weekend in Lisbon.md", library).click();
      const sample = page("Weekend in Lisbon.md");
      await sample.getByText("Preview", { exact: true }).waitFor();
      await sample.getByText("Lunch at the river, table for four").waitFor();
      assert.equal(await sample.getByText(/^From /).count(), 0, "nobody is said to have made it");
      await press("Escape");
      await profile().waitFor();
      return;
    }
    await button("Ask for a page", library).click();
    await hasKeys(message());
    await waitFor(async () => (await message().inputValue()) === "Write me a page about ", { message: "it is begun" });
    await message().fill("");
    const [list, drawing] = [path.join(there().folder, "prices.csv"), path.join(there().folder, "cup.svg")];
    await mkdir(there().folder, { recursive: true });
    await writeFile(list, 'Piece,Price\n"Cup, large",18\n');
    await writeFile(drawing, '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="teal"/></svg>');
    const sent = await ada.tool("send_message", { to: "user", text: "Here they are", files: [list, drawing] });
    assert.ok(sent.ok, sent.text);
    await button("Open prices.csv", library).click();
    const file = page("prices.csv");
    await file.getByRole("cell", { name: "Cup, large" }).waitFor();
    await file.getByText(/^From Ada, today at /).waitFor();
    await press("Escape");
    await button("Open cup.svg", library).click();
    await crew.window.getByRole("dialog").getByText("cup.svg").waitFor();
    await press("Escape");
    await hasKeys(button("Open cup.svg", library));
    assert.equal(await library.getByText("Preview", { exact: true }).count(), 0);
  });

  test("a routine is begun for it, on its side, and is there once it is made", async () => {
    await part("Routines").getByRole("button", { name: "Every Monday" }).click();
    const draft = right().getByRole("region", { name: "New routine" });
    await draft.getByRole("combobox", { name: "Bot" }).getByText("Ada").waitFor();
    // Nothing was typed, so there is nothing to ask about.
    await press("Escape");
    await right().getByRole("region", { name: "Routines" }).waitFor();
    await crew.window.getByRole("tab", { name: "Profile" }).click();
    await part("Routines").getByRole("button", { name: "Every Monday" }).click();
    await draft.getByRole("textbox", { name: "Name" }).fill("Stock check");
    await draft.getByRole("textbox", { name: "Instructions" }).fill("Count the bowls");
    await draft.getByRole("button", { name: "Save" }).click();
    await right().getByRole("region", { name: "Stock check" }).waitFor();
    await crew.window.getByRole("tab", { name: "Profile" }).click();
    await button("Stock check").getByText("").first().waitFor({ state: "attached" });
    await part("Routines").getByText(/^Mondays at 9:00 am/).waitFor();
    await button("Stock check").click();
    await right().getByRole("region", { name: "Stock check" }).waitFor();
    await crew.window.getByRole("tab", { name: "Profile" }).click();
  });

  test("its permissions are changed from here, and the chat has them", async () => {
    await button("Permissions: Full access", part("Runs with")).click();
    await crew.window.getByRole("menuitemradio", { name: "Auto" }).click();
    await button("Permissions: Auto", part("Runs with")).waitFor();
    await waitFor(async () => (await row())?.autonomy === "auto", { message: "its machine has them" });
    await middle().getByRole("button", { name: "Permissions: Auto" }).waitFor();
  });

  test("its tab goes to the middle, comes back after a reload, and is found from everywhere", async () => {
    await crew.window.getByRole("tab", { name: "Profile" }).click({ button: "right" });
    await crew.window.getByRole("menuitem", { name: "Move to the middle" }).click();
    await middle().getByRole("region", { name: "Ada, profile" }).waitFor();
    await crew.reload();
    await middle().getByRole("region", { name: "Ada, profile" }).waitFor();
    await press(`${MOD}+w`);
    assert.equal(await profile().count(), 0);

    await sidebar().getByRole("button", { name: "Bea", exact: true }).click({ button: "right" });
    await crew.window.getByRole("menuitem", { name: "Profile" }).click();
    await profile("Bea").waitFor();
    await crew.window.getByRole("tab", { name: "Profile" }).click({ button: "right" });
    await crew.window.getByRole("menuitem", { name: "Message" }).click();
    await hasKeys(message().last());
    await press(`${MOD}+k`);
    await crew.window.getByRole("option", { name: "Profile of Bea" }).waitFor();
    await press("Escape");
  });

  test("deleted from its profile, it takes its tabs with it", async () => {
    await button("More for Bea", profile("Bea")).click();
    await crew.window.getByRole("menuitem", { name: "Delete" }).click();
    await crew.window.getByRole("menu").getByText("Delete Bea?").waitFor();
    await crew.window.getByRole("menuitem", { name: "Delete" }).click();
    await profile("Bea").waitFor({ state: "detached" });
    await sidebar().getByRole("button", { name: "Bea", exact: true }).waitFor({ state: "detached" });
    assert.equal(await crew.window.getByRole("tab", { name: "Bea" }).count(), 0);
  });
}

describe("here", () => {
  before(async () => {
    crew = await launchCrew();
    crew.window.setDefaultTimeout(15_000);
  });
  after(() => crew?.close());
  works(() => ({ on: undefined, request: crew.request, workspaceId: crew.workspaces[0]!.id, folder: path.join(crew.root, "papers"), told: true }));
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
  works(() => ({ on: { machine: "devbox", workspaceId: workspace.id, request }, request, workspaceId: workspace.id, folder: path.join(crew.root, "papers"), told: !process.env.E2E_REMOTE_CREWD }));

  test("with its machine off it says so, and nothing can be changed", async () => {
    await sidebar().getByRole("button", { name: "Ada", exact: true }).click({ button: "right" });
    await crew.window.getByRole("menuitem", { name: "Profile" }).click();
    await button("Add to its memory").waitFor();
    remote.link(false);
    await profile().getByText("devbox is off").waitFor({ timeout: 20_000 });
    assert.ok(await button("Add to its memory").isDisabled());
    assert.equal(await profile().getByRole("textbox", { name: "Name" }).getAttribute("readonly"), "");
    // What was known of it stays.
    await button("The café note 23").waitFor();
    remote.link(true);
    await waitFor(() => button("Add to its memory").isEnabled(), { message: "it is back", timeout: 30_000 });
  });
});
