// The Connectors page of Settings, against servers of the spec's own: from the first press to connected, given up, not allowed or failed; the
// accounts of one; one by its address, with a sign-in, a key or nothing; and what the agents bring. The person's browser is a fetch.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Locator } from "playwright-core";
import type { Connector, SignIn } from "../src/lib/protocol.ts";
import type { Session, Workspace } from "../src/lib/types.ts";
import { allowFakes, connectorRow, connectorsOf, decide, group, listInRegistry, openConnectors, pageOpenedBy, settings } from "./connectors.ts";
import { drawn, picturesOf } from "./pictures.ts";
import { fakeConnector, type FakeConnector } from "./fakeConnector.ts";
import { addRemote, launchCrew, MOD, remoteRequest, signInTurn, waitFor, wordsOf, type Crew, type RemoteDaemon } from "./harness.ts";

let crew: Crew;
const pictures = (name: string) => picturesOf(crew, name);
let notes: FakeConnector;
let keyed: FakeConnector;
let open: FakeConnector;
let release: () => Promise<void>;

before(async () => {
  release = await signInTurn();
  allowFakes();
  // The fake claude's own, which the sandbox's daemon does not read otherwise.
  process.env.CREW_SANDBOX_SERVERS = "1";
  [notes, keyed, open] = await Promise.all([fakeConnector(), fakeConnector("key"), fakeConnector("nothing")]);
  crew = await launchCrew({ repos: ["app", "site"] });
  await drawn(crew);
  // What the agents have is read as the page first opens.
  await writeFile(
    path.join(crew.home, "fake-claude-mcp.json"),
    JSON.stringify([
      { name: "tracker", status: "needs-auth", scope: "user", config: { type: "http", url: "https://tracker.invalid/mcp" } },
      { name: "local-files", status: "failed", error: "npx exited with 1", scope: "user", config: { command: "npx", args: ["local-files"] } },
    ]),
  );
  listInRegistry(crew.userData, [
    { name: "com.notion/mcp", title: "Notion MCP", description: "Search pages and write new ones", publisher: "notion.com", remoteUrl: notes.url },
    { name: "app.linear/linear", title: "Linear", description: "Issues and projects", publisher: "linear.app" },
    { name: "io.github.someone/notion-extra", title: "Notion extra", description: "Someone else's", publisher: "github.com", remoteUrl: notes.url, firstParty: false },
  ]);
});

after(async () => {
  await crew?.close();
  await Promise.all([notes, keyed, open].map((server) => server?.close()));
  await release?.();
});

const page = () => settings(crew);
const button = (name: string | RegExp) => page().getByRole("button", { name, exact: typeof name === "string" });
const card = (name: string) => crew.window.getByRole("dialog", { name });
const accounts = () => page().getByRole("region", { name: "Accounts" }).or(page().locator("section").filter({ has: crew.window.getByRole("heading", { name: "Accounts" }) })).first();
const account = (who: string) => accounts().getByRole("listitem").filter({ hasText: who });
const accountsOf = async (name: string) => (await connectorsOf(crew)).find((one) => one.name.startsWith(name))?.accounts ?? [];
const groups = () => page().getByRole("heading", { level: 2 }).allInnerTexts();
/** Those of the chat that is open, however its chip says it, and what opens beside it. */
const menu = () => crew.window.getByRole("menu", { name: /^(Connectors|Connect apps)$/ });
const adding = () => crew.window.getByRole("menu", { name: "Add new", exact: true });
const line = (name: string) => menu().getByRole("menuitem", { name, exact: true });
const search = () => crew.window.getByRole("searchbox", { name: "Search apps" });
/** Escape closes one at a time. */
async function closeMenu() {
  const open = () => crew.window.locator("[role=menu][data-open], [role=dialog][data-open]").count();
  for (let left = await open(); left > 0; left--) {
    await crew.window.keyboard.press("Escape");
    await waitFor(async () => (await open()) === left - 1, { message: "Escape closes one" });
  }
  await menu().waitFor({ state: "detached" });
}
const composer = () => crew.window.getByRole("tabpanel", { name: "Open tab", exact: true });
const lit = (place: Locator) => place.locator("[data-highlighted]").evaluateAll((all) => all.map((one) => (one as HTMLElement).ariaLabel ?? (one as HTMLElement).innerText.trim().split("\n")[0]).join());
const logosIn = (place: Locator) => place.locator("img").evaluateAll((all) => all.map((one) => (one as HTMLImageElement).src));
const [app, site] = [() => crew.workspaces[0]!, () => crew.workspaces[1]!];

test("with none, one is connected from the chat with a press, and what was written stays", async () => {
  await crew.request<Session>("session_create", { workspaceId: app().id, kind: "terminal", name: "Plan", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Plan", exact: true }).click();
  await composer().locator("[data-write]").fill("half a message");
  const chip = composer().getByRole("button", { name: "Connect apps" });
  const shown = await logosIn(chip);
  assert.equal(shown.length, 3);
  await chip.click();
  await menu().getByText("Connect your first app").waitFor();
  assert.equal(await menu().getByRole("menuitem").count(), 1, "there is one thing to do");
  await pictures("apps-vacio-sin-apps");
  await line("Add new").click();
  const apps = adding();
  const notion = apps.getByRole("menuitem", { name: "Connect Notion" });
  await notion.waitFor();
  await waitFor(() => search().evaluate((field) => field === document.activeElement), { message: "what is typed looks for one" });
  // The best known are there at once, and those the chip shows. Those of Google are not set up in this build: they are not offered.
  const offered = await apps.getByRole("menuitem").evaluateAll((all) => all.map((one) => one.ariaLabel));
  assert.deepEqual(offered.slice(0, 3), ["Connect Notion", "Connect Linear", "Connect Atlassian"]);
  assert.ok(!offered.some((name) => /Gmail|Google|Drive/.test(name!)), offered.join());
  const listed = await logosIn(apps);
  assert.ok(shown.every((logo) => listed.includes(logo)));
  await pictures("apps-agregar");
  const denied = await pageOpenedBy(crew, () => notion.click());
  await apps.getByText("Finish in your browser").waitFor();
  await decide(denied, false);
  await apps.getByText("It was not allowed").waitFor();
  // Closed meanwhile, it goes on.
  const allowed = await pageOpenedBy(crew, () => notion.click());
  await closeMenu();
  await decide(allowed, true);
  await composer().getByRole("button", { name: "Connectors", exact: true }).click();
  assert.equal(await menu().getByRole("menuitemcheckbox", { name: /Notion/ }).getAttribute("aria-checked"), "true");
  assert.deepEqual((await accountsOf("Notion")).map(({ workspaces }) => workspaces), [[app().id]], "it is for the chat's workspace");
  assert.equal(await wordsOf(composer().locator("[data-write]")), "half a message");
  await closeMenu();
  // The rest starts with none.
  await crew.request("connector_remove", { connectorId: (await connectorsOf(crew))[0]!.id });
  await crew.reload();
  assert.deepEqual(await logosIn(chip), shown, "a chat keeps the ones it shows");
});

test("coming back from the page of connectors finds what was written", async () => {
  await openConnectors(crew);
  await page().getByRole("heading", { name: "Connectors", exact: true }).waitFor();
  await connectorRow(crew, "Notion").waitFor();
  await connectorRow(crew, "tracker").waitFor();
  assert.deepEqual((await groups()).filter((name) => name !== "Google"), ["Popular", "From your agents"]);
  await crew.window.keyboard.press("Escape");
  await page().waitFor({ state: "detached" });
  assert.equal(await wordsOf(composer().locator("[data-write]")), "half a message");
});

test("+ asks once where it is for, waits for the person's browser, and the line says it is connected without moving", async () => {
  await openConnectors(crew);
  const row = connectorRow(crew, "Notion");
  await button("Connect Notion").click();
  const asked = card("Connect Notion");
  assert.equal(await asked.getByRole("checkbox", { name: "All workspaces" }).getAttribute("aria-checked"), "true");
  await asked.getByRole("checkbox", { name: "site" }).click();
  assert.equal(await asked.getByRole("checkbox", { name: "All workspaces" }).getAttribute("aria-checked"), "false");
  const first = await pageOpenedBy(crew, () => asked.getByRole("button", { name: "Continue" }).click());
  await row.getByText("Finish in your browser").waitFor();
  const at = await row.boundingBox();
  const again = await pageOpenedBy(crew, () => button("Open the page of Notion again").click());
  assert.equal(again.href, first.href);
  await decide(again, true);
  await row.getByRole("img", { name: "Connected" }).waitFor();
  await row.getByText("ana@fieldnotes.example").waitFor();
  assert.deepEqual(await row.boundingBox(), at);
  assert.deepEqual((await accountsOf("Notion")).map(({ workspaces }) => workspaces), [[site().id]]);

  // Once the person looks for something else, it is where it belongs.
  await page().getByRole("radio", { name: "Connected" }).click();
  assert.deepEqual(await group(crew, "Connected").getByRole("button").evaluateAll((all) => all.map((one) => one.ariaLabel)), ["Notion"]);
  await page().getByRole("radio", { name: "All", exact: true }).click();
});

test("what was not allowed says so, what is given up leaves nothing, and neither stays connected", async () => {
  await button("Add your own").click();
  await page().getByRole("textbox", { name: "Address" }).fill(notes.url.replace("/mcp", "/mcp?team=2"));
  // Its address is another, but it is the same server: it does not sign in for it.
  await crew.window.keyboard.press("Escape");
  await connectorRow(crew, "Linear").waitFor();

  await openRow("Notion");
  const denied = await pageOpenedBy(crew, async () => {
    await button("Add account").click();
    await card("Add account to Notion").getByRole("button", { name: "Continue" }).click();
  });
  await page().getByText("Finish in your browser").waitFor();
  await decide(denied, false);
  await page().getByRole("alert").getByText("It was not allowed").waitFor();
  assert.equal((await accountsOf("Notion")).length, 1);
  await pageOpenedBy(crew, () => button("Try again").click());
  await button("Cancel").click();
  await page().getByText("Finish in your browser").waitFor({ state: "detached" });
  await waitFor(async () => (await accountsOf("Notion")).length === 1, { message: "the one that was given up goes" });
  await back();
});

const openRow = (name: string) => connectorRow(crew, name).getByRole("button", { name, exact: true }).click();
async function back() {
  await button("Back to Connectors").click();
  await page().getByRole("textbox", { name: "Search connectors" }).waitFor();
}

test("an account more: who each is, where it is for, and what it can do", async () => {
  await openRow("Notion");
  notes.who = "bo@fieldnotes.example";
  const allowed = await pageOpenedBy(crew, async () => {
    await button("Add account").click();
    await card("Add account to Notion").getByRole("button", { name: "Continue" }).click();
  });
  await decide(allowed, true);
  await account("bo@fieldnotes.example").waitFor();
  await account("ana@").getByRole("button", { name: /^Where .*: site$/ }).click();
  const where = card("Where ana@fieldnotes.example is used");
  await where.getByRole("checkbox", { name: "app" }).click();
  await waitFor(async () => (await accountsOf("Notion"))[0]!.workspaces?.length === 2, { message: "it is for both" });
  await where.getByRole("checkbox", { name: "All workspaces" }).click();
  await waitFor(async () => (await accountsOf("Notion"))[0]!.workspaces === null, { message: "it is for all, and those to come" });
  await crew.window.keyboard.press("Escape");
  await account("ana@").getByRole("button", { name: /^Where .*: All workspaces$/ }).waitFor();

  await button("Actions").click();
  await page().getByRole("switch", { name: "Create page" }).click();
  await waitFor(async () => (await accountsOf("Notion"))[0]!.toolsOff.join() === "create_page", { message: "one thing is off" });
  await button("Actions").click();
  assert.equal(await page().getByRole("switch").count(), 0);
  await back();
  await connectorRow(crew, "Notion").getByText("2 accounts").waitFor();
});

test("one that is signed out or does not answer is first, with the way to mend it", async () => {
  const [ana] = await accountsOf("Notion");
  notes.signOut();
  await crew.request("account_refresh", { accountId: ana!.id }).catch(() => {});
  await group(crew, "Needs you").getByText("Signed out").waitFor();
  assert.equal((await groups())[0], "Needs you");
  notes.who = "ana@fieldnotes.example";
  await decide(await pageOpenedBy(crew, () => button("Sign in to Notion").click()), true);
  await waitFor(async () => (await accountsOf("Notion"))[0]!.state === "connected", { message: "it is signed in" });

  notes.up = false;
  await crew.request("account_refresh", { accountId: ana!.id }).catch(() => {});
  await group(crew, "Needs you").getByText("Not answering").waitFor();
  notes.up = true;
  await button("Try Notion again").click();
  await waitFor(async () => (await accountsOf("Notion"))[0]!.state === "connected", { message: "it answers" });
});

test("removing an account asks, and the last one leaves the connector as it was before", async () => {
  await openRow("Notion");
  for (const who of ["bo@fieldnotes.example", "ana@fieldnotes.example"]) {
    await button(`More for ${who}`).click();
    await crew.window.getByRole("menuitem", { name: "Remove" }).click();
    await crew.window.getByText(`Remove ${who}?`).waitFor();
    assert.equal((await accountsOf("Notion")).length, who.startsWith("bo") ? 2 : 1);
    await crew.window.getByRole("menuitem", { name: "Remove" }).click();
    await account(who).waitFor({ state: "detached" });
  }
  await button("Connect").waitFor();
  assert.equal((await connectorsOf(crew)).some(({ name }) => name.startsWith("Notion")), false);
  await back();
});

test("from a workspace: the same rows, what is connected is one press away, and what is new is connected in Settings and is there on the way back", async () => {
  const ofIt = crew.window.getByRole("dialog", { name: "Workspace settings" });
  const used = (name: string) => ofIt.getByRole("region", { name: "Connected" }).getByRole("listitem").filter({ hasText: name });
  await crew.window.keyboard.press("Escape");
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Workspace settings" }).click();
  await crew.window.getByRole("navigation", { name: "Workspace settings" }).getByRole("button", { name: "Connectors" }).click();
  // None is connected anywhere: the popular ones, and the way to them all.
  await ofIt.getByRole("region", { name: "Popular" }).getByRole("listitem").filter({ hasText: "Notion" }).waitFor();
  assert.equal(await ofIt.getByRole("button", { name: "Add", exact: true }).count(), 0);
  await ofIt.getByRole("button", { name: "Show all" }).click();
  await button("Connect Notion").waitFor();
  await crew.window.keyboard.press("Escape");
  await ofIt.getByRole("button", { name: "Show all" }).click();
  await button("Connect Notion").click();
  const mine = crew.window.getByRole("dialog", { name: "Connect Notion" }).getByRole("checkbox", { checked: true });
  assert.equal(await mine.count(), 1, "it is for the workspace they came from");
  const [here, there] = (await mine.innerText()) === "app" ? [app(), site()] : [site(), app()];
  await decide(await pageOpenedBy(crew, () => crew.window.getByRole("dialog", { name: "Connect Notion" }).getByRole("button", { name: "Continue" }).click()), true);
  await used("ana@fieldnotes.example").waitFor();
  assert.deepEqual((await accountsOf("Notion")).map(({ workspaces }) => workspaces), [[here.id]]);
  await waitFor(() => used("Notion").getByRole("button", { name: "Notion", exact: true }).evaluate((one) => one === document.activeElement), { message: "the keys are on it" });

  // For every workspace, it is taken out of this one alone.
  const id = (await accountsOf("Notion"))[0]!.id;
  await crew.request("account_workspaces_set", { accountId: id, workspaces: null });
  await used("Notion").getByRole("button", { name: /^Remove Notion/ }).click();
  await crew.window.getByRole("dialog", { name: /^Remove Notion from/ }).getByRole("button", { name: "Remove" }).click();
  await ofIt.getByText("No connectors here yet").waitFor();
  const kept = (await accountsOf("Notion"))[0]!.workspaces!;
  assert.ok(kept.includes(there.id) && !kept.includes(here.id));
  await ofIt.getByRole("button", { name: "Add", exact: true }).click();
  await crew.window.getByRole("option", { name: /^Notion/ }).click();
  await used("ana@fieldnotes.example").waitFor();
  await waitFor(async () => (await accountsOf("Notion"))[0]!.workspaces!.includes(here.id), { message: "it is on here again" });

  for (const { id: connectorId, name } of await connectorsOf(crew)) if (name.startsWith("Notion")) await crew.request("connector_remove", { connectorId });
  await crew.window.keyboard.press("Escape");
  await openConnectors(crew);
});

test("a search finds in the registry, and someone else's is read about before it is connected", async () => {
  await page().getByRole("textbox", { name: "Search connectors" }).fill("notion");
  await group(crew, "Found").nth(1).waitFor();
  await button("Connect Notion extra").click();
  await page().getByText("Not made by the service itself. Connect it only if you trust github.com", { exact: false }).waitFor();
  await crew.window.keyboard.press("Escape");
  assert.equal(await page().getByRole("textbox", { name: "Search connectors" }).inputValue(), "notion", "the list is as it was left");
  await page().getByRole("textbox", { name: "Search connectors" }).press("Escape");
  await connectorRow(crew, "Linear").waitFor();
});

test("one of the person's own asks for what it asks for: a key, which nothing keeps, or nothing", async () => {
  await button("Add your own").click();
  await page().getByRole("textbox", { name: "Address" }).fill(keyed.url);
  await page().getByRole("textbox", { name: "Name" }).fill("House");
  await button("Connect").click();
  const key = page().getByRole("textbox", { name: "Key" });
  await key.fill("sk-wrong");
  await key.press("Enter");
  await page().getByRole("alert").getByText("House did not take that key").waitFor();
  assert.deepEqual(await connectorsOf(crew), [], "one that did not connect is not left behind");
  await page().getByRole("textbox", { name: "Key" }).fill("sk-right");
  await button("Connect").click();
  await page().getByRole("heading", { name: "House" }).waitFor();
  await account("Account 1").waitFor();
  assert.equal(keyed.keys.includes("sk-wrong") && keyed.keys.includes("sk-right"), true);
  const kept = await crew.window.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.documentElement.outerHTML]));
  assert.equal(kept.includes("sk-right") || kept.includes("sk-wrong"), false, "the window has no key");
  // Its service does not say who it is: the person does.
  await button("More for Account 1").click();
  await crew.window.getByRole("menuitem", { name: "Rename" }).click();
  await page().getByRole("textbox", { name: "Name" }).fill("The house");
  await crew.window.keyboard.press("Enter");
  await waitFor(async () => (await accountsOf("House"))[0]!.label === "The house", { message: "it has its name" });
  await back();

  await button("Add your own").click();
  await page().getByRole("textbox", { name: "Address" }).fill(open.url);
  await page().getByRole("textbox", { name: "Address" }).press("Enter");
  await account("Account 1").waitFor();
  await back();

  await button("Add your own").click();
  await page().getByRole("textbox", { name: "Address" }).fill("http://127.0.0.1:9/mcp");
  await button("Connect").click();
  await page().getByRole("alert").getByText("Couldn’t connect. Check the connection and try again").waitFor();
  await crew.window.keyboard.press("Escape");
});

/** Once it is done opening: until then it is scaled. */
const settled = () =>
  waitFor(() => menu().first().evaluate((one) => one.getBoundingClientRect().width === (one as HTMLElement).offsetWidth && one.getAnimations({ subtree: true }).length === 0), { message: "the menu is still" });

test("the chat's chip has them, and the way to manage them", async () => {
  await crew.window.keyboard.press(`${MOD}+,`);
  await page().waitFor({ state: "detached" });
  await composer().getByRole("button", { name: "Connectors", exact: true }).click();
  await menu().getByText("Apps in this workspace").waitFor();
  const switches = menu().getByRole("menuitemcheckbox");
  assert.equal(await switches.count(), 2);
  await pictures("apps-lleno");
  const chip = composer().getByRole("button", { name: /^(Connectors|Connect apps)$/ });
  const logos = chip.locator(":scope > span:last-child > *");
  assert.equal(await logos.count(), 2);
  // What is turned off stays under the pointer, and the chip as it was, until it is closed.
  await settled();
  const foot = await line("Manage connectors").boundingBox();
  for (const one of await switches.all()) {
    await one.click();
    await waitFor(async () => (await one.getAttribute("aria-checked")) === "false", { message: "it is off here" });
  }
  await waitFor(async () => (await accountsOf("House")).every(({ workspaces }) => workspaces?.includes(app().id) === false), { message: "it is kept" });
  assert.deepEqual(await line("Manage connectors").boundingBox(), foot);
  await closeMenu();
  await chip.getByText("Connect apps").waitFor();
  assert.equal(await logos.count(), 2);

  // With none on there is one thing to do. All of it with the keys.
  const { keyboard } = crew.window;
  // Out of the way: what opens under the pointer would be lit by it.
  await crew.window.mouse.move(2, 2);
  await chip.focus();
  await keyboard.press("Enter");
  await menu().getByText("Bring your apps in").waitFor();
  await waitFor(async () => (await lit(menu())) === "Add new", { message: "what there is to do is lit" });
  assert.deepEqual(await menu().getByRole("menuitem").allInnerTexts(), ["Add new"]);
  await pictures("apps-vacio-con-apps");
  await keyboard.press("Enter");
  // What is connected is first, and then what there is to connect. Each says what a press does.
  const offered = () => adding().getByRole("menuitem").evaluateAll((all) => all.map((one) => `${one.ariaLabel}: ${(one as HTMLElement).innerText.trim().split("\n").at(-1)}`));
  const free = adding().getByRole("menuitem", { name: /^Add / });
  const isWriting = () => search().evaluate((field) => field === document.activeElement);
  await free.nth(1).waitFor();
  const [one, other, ...rest] = await offered();
  assert.match(one!, /^Add .*: Add$/);
  assert.match(other!, /^Add .*: Add$/);
  assert.equal(rest[0], "Connect Notion: Connect");
  assert.ok(rest.every((said) => !said.startsWith("Add")));
  await waitFor(isWriting, { message: "the keys are in the search" });
  await pictures("apps-mezcla");

  // Found by whose it is too.
  await keyboard.type("the hou");
  await waitFor(async () => (await lit(adding())) === "Add House, The house", { message: "it is found by its account" });
  assert.equal(await free.count(), 1);
  await search().fill("");
  await waitFor(async () => (await free.count()) === 2 && one!.startsWith(await lit(adding())), { message: "the first is lit" });

  // It goes to the workspace at once, the next is lit, and nothing else moves.
  await settled();
  const at = await adding().boundingBox();
  await keyboard.press("Enter");
  await waitFor(async () => (await free.count()) === 1 && other!.startsWith(await lit(adding())), { message: "the next one is lit" });
  await menu().getByText("Apps in this workspace").waitFor();
  assert.deepEqual(await switches.evaluateAll((all) => all.map((line) => [line.ariaLabel, line.ariaChecked])), [[one!.slice("Add ".length, -": Add".length), "true"]]);
  await adding().locator(".apps-taken").waitFor({ state: "detached" });
  await settled();
  assert.deepEqual(await adding().boundingBox(), at);
  assert.equal(await isWriting(), true);
  await pictures("apps-anadida");

  // Escape goes back to what opened it, with another line over it by now.
  await keyboard.press("Escape");
  await adding().waitFor({ state: "detached" });
  await waitFor(async () => (await lit(menu())) === "Add new", { message: "its line is lit" });
  // What is turned off is there to be turned on again until the menu is closed.
  await keyboard.press("ArrowUp");
  await keyboard.press("Enter");
  await waitFor(async () => (await switches.first().getAttribute("aria-checked")) === "false", { message: "it is off" });
  await keyboard.press("ArrowDown");
  await keyboard.press("ArrowRight");
  await free.first().waitFor();
  assert.equal(await free.count(), 1, "it is not in two places");
  // Whatever it is scaled by as it opens.
  const tall = () => adding().evaluate((menu) => (menu as HTMLElement).offsetHeight);
  const height = await tall();
  await keyboard.type("line");
  await waitFor(async () => (await lit(adding())) === "Connect Linear", { message: "what was found is lit" });
  await keyboard.type("zzz");
  await adding().getByText("Nothing found").waitFor();
  assert.equal(await tall(), height);
  await closeMenu();
  await waitFor(async () => (await accountsOf("House")).every(({ workspaces }) => !workspaces!.includes(app().id)), { message: "none is on" });

  // With the pointer: open again, both are there to be added, one after the other.
  await chip.click();
  await line("Add new").click();
  for (const left of [1, 0]) {
    await free.first().click();
    await waitFor(async () => (await free.count()) === left, { message: "it goes" });
  }
  await waitFor(async () => (await switches.count()) === 2, { message: "both are of this workspace" });
  await closeMenu();
  await waitFor(async () => (await chip.getAttribute("aria-label")) === "Connectors", { message: "the chip has them again" });

  await chip.click();
  await line("Manage connectors").click();
  await menu().waitFor({ state: "detached" });
  await connectorRow(crew, "House").waitFor();
});

test("two accounts of an app are told apart in the chat, and one that is signed out is signed in from there", async () => {
  await crew.window.keyboard.press(`${MOD}+,`);
  await page().waitFor({ state: "detached" });
  await waitFor(() => composer().locator("[data-write]").evaluate((area) => area === document.activeElement), { message: "back from the page, the keys are in the field" });
  const made = await crew.request<Connector>("connector_add", { registryName: "com.notion/mcp", builtin: null, url: null, name: null });
  const own = made.id;
  for (const who of ["ana@fieldnotes.example", "ben@fieldnotes.example"]) {
    notes.who = who;
    const { state, authUrl } = await crew.request<SignIn>("connector_connect", { connectorId: own, accountId: null, label: null, loginHint: null, workspaces: [app().id] });
    await crew.request("vault_callback", { state, url: (await fetch(authUrl, { redirect: "manual" })).headers.get("location") });
  }
  const chip = composer().getByRole("button", { name: "Connectors", exact: true });
  await chip.click();
  await menu().getByRole("menuitemcheckbox", { name: "Notion, ben@fieldnotes.example" }).waitFor();
  await menu().getByText("ben@fieldnotes.example").waitFor();
  // One logo for both, though they were connected with the chip not knowing.
  const logos = chip.locator(":scope > span:last-child > *");
  await waitFor(async () => (await logos.count()) === 3, { message: "the open chip has what the menu has" });
  await pictures("apps-cuentas");
  // An app that has one is not offered, but it is found, for one account more. Connected, it is with the rest and the menus stay.
  await line("Add new").click();
  await adding().getByRole("menuitem", { name: "Connect Linear" }).waitFor();
  const again = adding().getByRole("menuitem", { name: "Connect Notion", exact: true });
  assert.equal(await again.count(), 0);
  await crew.window.keyboard.type("notion");
  await again.getByText("Another account").waitFor();
  await pictures("apps-otra-cuenta");
  notes.who = "cam@fieldnotes.example";
  const third = await pageOpenedBy(crew, () => again.click());
  await again.getByText("Finish in your browser").waitFor();
  await decide(third, true);
  await menu().getByRole("menuitemcheckbox", { name: "Notion, cam@fieldnotes.example", checked: true }).waitFor();
  await again.waitFor({ state: "detached" });
  await search().waitFor();
  await closeMenu();

  // Over three, how many more there are.
  const more = await crew.request<Connector>("connector_add", { registryName: null, builtin: null, url: `${notes.url}?fourth`, name: "Zine" });
  const signing = await crew.request<SignIn>("connector_connect", { connectorId: more.id, accountId: null, label: null, loginHint: null, workspaces: [app().id] });
  await crew.request("vault_callback", { state: signing.state, url: (await fetch(signing.authUrl, { redirect: "manual" })).headers.get("location") });
  await chip.click();
  await chip.getByText("+1", { exact: true }).waitFor();
  assert.equal(await logos.count(), 4);
  await pictures("apps-mas");
  await closeMenu();
  await crew.request("connector_remove", { connectorId: more.id });

  notes.signOut();
  const held = (await connectorsOf(crew)).find(({ id }) => id === own)!.accounts.find(({ identity }) => identity?.startsWith("ben"))!;
  await crew.request("account_refresh", { accountId: held.id }).catch(() => {});
  await chip.click();
  const mend = menu().getByRole("menuitem", { name: "Sign in: Notion, ben@fieldnotes.example" });
  await mend.waitFor();
  await pictures("apps-caducada");
  const opened = await pageOpenedBy(crew, () => mend.click());
  await menu().getByText("Finish in your browser").waitFor();
  await decide(opened, true);
  await menu().getByRole("menuitemcheckbox", { name: "Notion, ben@fieldnotes.example" }).waitFor();
  await closeMenu();
  await crew.request("connector_remove", { connectorId: own });
  notes.who = "ana@fieldnotes.example";
  await openConnectors(crew);
});

test("what the agents bring is turned off for Crew, signed in to and taken out where it is set up", async () => {
  await openRow("tracker");
  const use = page().getByRole("switch", { name: "Use it here" });
  await use.click();
  const listed = async () => (await crew.request<{ provider: string; servers: { name: string; offInCrew: boolean; state: string }[] }[]>("provider_servers_list", { refresh: false })).find(({ provider }) => provider === "claude")!.servers;
  await waitFor(async () => (await listed()).find(({ name }) => name === "tracker")!.offInCrew, { message: "Crew leaves it out" });
  assert.equal(await button("Sign in").count(), 0, "what is off asks for nothing");
  await use.click();
  await waitFor(async () => !(await listed()).find(({ name }) => name === "tracker")!.offInCrew, { message: "Crew has it again" });

  const asked = await pageOpenedBy(crew, () => button("Sign in").click());
  await button("Open again").waitFor();
  await fetch(`${asked.searchParams.get("redirect_uri")}?code=c&state=${asked.searchParams.get("state")}`);
  await waitFor(async () => (await listed()).find(({ name }) => name === "tracker")!.state === "connected", { message: "its CLI is signed in", timeout: 20_000 });
  await button("Sign in").waitFor({ state: "detached" });
  await back();

  await openRow("local-files");
  await page().getByRole("alert").getByText("npx exited with 1").waitFor();
  await button("Remove from Claude").click();
  await card("Remove local-files from Claude?").getByRole("button", { name: "Remove" }).click();
  await connectorRow(crew, "tracker").waitFor();
  await connectorRow(crew, "local-files").waitFor({ state: "detached" });
  assert.equal((await readFile(path.join(crew.home, "fake-claude-mcp.json"), "utf8")).includes("local-files"), false);
});

test("those another machine keeps are the ones that are seen, there is no empty place besides, and with two one can be gone to from the other", async () => {
  if (await page().isVisible()) await crew.window.keyboard.press(`${MOD}+,`);
  await page().waitFor({ state: "detached" });
  // This window's own has none left.
  for (const { id } of await connectorsOf(crew)) await crew.request("connector_remove", { connectorId: id });
  const vega = await addRemote(crew, "vega", { env: { CREW_CONNECTORS_INSECURE: "1" } });
  try {
    const keep = async (name: string, url: string) => {
      const made = await remoteRequest<Connector>(vega, "connector_add", { registryName: null, builtin: null, url, name });
      const { state, authUrl } = await remoteRequest<SignIn>(vega, "connector_connect", { connectorId: made.id, accountId: null, label: null, loginHint: null, workspaces: null });
      const back = (await fetch(authUrl, { redirect: "manual" })).headers.get("location");
      await remoteRequest(vega, "vault_callback", { state, url: back });
    };
    await keep("Diary", notes.url);
    await openConnectors(crew);
    await group(crew, "Connected").getByText("ana@fieldnotes.example").waitFor();
    assert.equal(await page().getByRole("combobox", { name: "Machine" }).count(), 0, "one place is no choice");

    // What is connected now is kept there too.
    await button("Add your own").click();
    await page().getByRole("textbox", { name: "Address" }).fill(`${notes.url}?second`);
    await decide(await pageOpenedBy(crew, () => button("Connect").click()), true);
    await account("ana@fieldnotes.example").waitFor();
    assert.equal((await remoteRequest<Connector[]>(vega, "connectors_list")).length, 2);
    assert.deepEqual(await connectorsOf(crew), []);
    await account("ana@").getByRole("button", { name: /^Where/ }).waitFor();
    await back();
    await crew.window.keyboard.press("Escape");

    // A chat of that machine has the same.
    const folder = await crew.makeRepo("orchard");
    const orchard = await openFolder(vega, folder, "Orchard");
    await remoteRequest(vega, "session_create", { workspaceId: orchard, kind: "terminal", name: "Pruning", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
    await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Pruning", exact: true }).click();
    await composer().getByRole("button", { name: "Connectors", exact: true }).click();
    await waitFor(async () => (await menu().getByRole("menuitemcheckbox").count()) === 2, { message: "both are there" });
    await menu().getByRole("menuitemcheckbox", { name: /Diary/ }).click();
    await waitFor(async () => (await remoteRequest<Connector[]>(vega, "connectors_list")).find(({ name }) => name === "Diary")!.accounts[0]!.workspaces?.includes(orchard) === false, { message: "it is off in that workspace" });
    await line("Manage connectors").click();
    await connectorRow(crew, "Diary").waitFor();

    // This window's machine has one of its own: then both are places.
    const own = await crew.request<Connector>("connector_add", { registryName: null, builtin: null, url: open.url, name: "Local" });
    await crew.request("connector_key_set", { connectorId: own.id, accountId: null, key: "", workspaces: null });
    await crew.window.reload();
    const machine = page().getByRole("combobox", { name: "Machine" });
    await machine.waitFor();
    assert.equal(await machine.innerText(), "vega", "that of the chat it was opened from");
    await machine.click();
    await crew.window.getByRole("option").filter({ hasNotText: "vega" }).click();
    await connectorRow(crew, "Local").waitFor();
    assert.equal(await connectorRow(crew, "Diary").count(), 0);

    await crew.request("connector_remove", { connectorId: own.id });
    await vega.stop();
    await crew.window.reload();
    await page().getByText("vega keeps your connectors, and is off").waitFor({ timeout: 30_000 });
  } finally {
    await vega.stop();
  }
});

/** A workspace of that machine, gone to. */
async function openFolder(remote: RemoteDaemon, dir: string, name: string): Promise<string> {
  const { id } = await remoteRequest<Workspace>(remote, "workspace_create", { name, path: dir });
  await crew.reload();
  await crew.window.keyboard.press(`${MOD}+k`);
  await crew.window.getByRole("dialog").getByRole("combobox").fill(name);
  await crew.window.getByRole("option", { name, exact: true }).waitFor();
  await crew.window.keyboard.press("Enter");
  return id;
}
