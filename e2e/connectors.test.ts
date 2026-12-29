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
import { openPhone } from "./phone.ts";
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
const menu = () => crew.window.getByRole("menu", { name: "Apps", exact: true });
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
/** The line that has the keys: lit, or the one that is focused. */
const lit = (place: Locator) => place.evaluate((menu) => {
  const lines = [...menu.querySelectorAll<HTMLElement>("[data-highlighted]")];
  const { activeElement } = document;
  if (lines.length === 0 && activeElement !== menu && menu.contains(activeElement)) lines.push(activeElement as HTMLElement);
  return lines.map((one) => one.ariaLabel ?? one.innerText.trim().split("\n").at(-1)).join();
});
const logosIn = (place: Locator) => place.locator("img").evaluateAll((all) => all.map((one) => (one as HTMLImageElement).src));
const [app, site] = [() => crew.workspaces[0]!, () => crew.workspaces[1]!];

test("with none, one is connected from the chat with a press, and what was written stays", async () => {
  await crew.request<Session>("session_create", { workspaceId: app().id, kind: "terminal", name: "Plan", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Plan", exact: true }).click();
  await composer().locator("[data-write]").fill("half a message");
  const chip = composer().getByRole("button", { name: "Apps", exact: true });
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
  await composer().getByRole("button", { name: "Apps", exact: true }).click();
  await menu().getByRole("menuitem", { name: "Remove Notion" }).waitFor();
  assert.deepEqual((await accountsOf("Notion")).map(({ workspaces }) => workspaces), [[app().id]], "it is for the chat's workspace");
  assert.equal(await wordsOf(composer().locator("[data-write]")), "half a message");
  await closeMenu();
  // The rest starts with none.
  await crew.request("connector_remove", { connectorId: (await connectorsOf(crew))[0]!.id });
  await crew.reload();
  assert.deepEqual(await logosIn(chip), shown, "a chat keeps the ones it shows");
});

test("the logos move a little under the pointer, and not at all under a finger", async () => {
  const at = (all: Locator) => all.evaluateAll((ones) => ones.map((one) => one.getBoundingClientRect()).map(({ x, y, width }) => [x, y, width].map((n) => Math.round(n * 10)).join()));
  await composer().getByRole("button", { name: "Apps", exact: true }).click();
  const cards = menu().locator(".fan-card");
  await line("Add new").waitFor();
  await settled();
  const rest = await at(cards);
  assert.equal(rest.length, 5);
  await line("Add new").hover();
  await settled();
  assert.notDeepEqual(await at(cards), rest);
  await closeMenu();

  const phone = await openPhone(crew);
  try {
    await phone.page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Plan", exact: true }).tap();
    /** Once it is the same for a while: some of the page's animations go on for good. */
    const still = async (read: () => Promise<string[]>) => {
      let last = "";
      await waitFor(async () => {
        const [before, now] = [last, (await read()).join()];
        last = now;
        await phone.page.waitForTimeout(300);
        return now !== "" && now === before;
      }, { message: "it is still" });
      return last;
    };
    const chip = phone.page.locator(".apps-chip:visible").last();
    await chip.waitFor();
    // By the chip, and as parts of it: the window behind the drawer goes back a little, and all of this with it.
    const logos = () =>
      chip.locator(".apps-logo").evaluateAll((ones) =>
        ones.map((one) => {
          const [logo, by] = [one.getBoundingClientRect(), one.closest(".apps-chip")!.getBoundingClientRect()];
          return [logo.x - by.x, logo.y - by.y, logo.width].map((n) => Math.round((n / by.width) * 100)).join();
        }),
      );
    const apart = await still(logos);
    assert.equal((await logos()).length, 3);
    await chip.tap();
    const add = phone.page.getByRole("menuitem", { name: "Add new", exact: true });
    await add.waitFor();
    assert.equal(await still(logos), apart);
    assert.ok((await add.boundingBox())!.height >= 44);
    // How they are to one another: what they are in may move.
    const hand = () => phone.page.locator(".fan-card").evaluateAll((ones) => ones.map((one) => [getComputedStyle(one).translate, getComputedStyle(one).rotate].join()));
    const held = await still(hand);
    assert.equal((await hand()).length, 5);
    await add.tap();
    await phone.page.getByRole("menu", { name: "Add new", exact: true }).waitFor();
    assert.equal(await still(hand), held);
    assert.deepEqual(phone.errors, []);
  } finally {
    await phone.close();
  }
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
  assert.equal(await asked.getByRole("option", { name: "All workspaces" }).getAttribute("aria-selected"), "true");
  // Taking it off leaves nowhere, so one workspace alone is two presses.
  await asked.getByRole("option", { name: "All workspaces" }).click();
  await asked.getByRole("option", { name: "site" }).click();
  assert.equal(await asked.getByRole("option", { name: "All workspaces" }).getAttribute("aria-selected"), "false");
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
  await account("ana@").getByRole("button", { name: /^Workspaces of .*: site$/ }).click();
  const where = card("Workspaces of ana@fieldnotes.example");
  await where.getByRole("option", { name: "app" }).click();
  await waitFor(async () => (await accountsOf("Notion"))[0]!.workspaces?.length === 2, { message: "it is for both" });
  await where.getByRole("option", { name: "All workspaces" }).click();
  await waitFor(async () => (await accountsOf("Notion"))[0]!.workspaces === null, { message: "it is for all, and those to come" });
  await crew.window.keyboard.press("Escape");
  await account("ana@").getByRole("button", { name: /^Workspaces of .*: All workspaces$/ }).waitFor();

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
  const mine = crew.window.getByRole("dialog", { name: "Connect Notion" }).getByRole("option", { selected: true });
  assert.equal(await mine.count(), 1, "it is for the workspace they came from");
  const [here, there] = (await mine.getAttribute("title")) === "app" ? [app(), site()] : [site(), app()];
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
  await composer().getByRole("button", { name: "Apps", exact: true }).click();
  await menu().getByText("Apps in this workspace").waitFor();
  const own = menu().locator("[data-app]");
  assert.equal(await own.count(), 2);
  const chip = composer().getByRole("button", { name: "Apps", exact: true });
  await chip.getByText("Apps", { exact: true }).waitFor();
  await pictures("apps-lleno");
  // Neither has a logo: the chip is the word alone, and in the menu they have an icon and no letter.
  const logos = chip.locator(".apps-logos");
  assert.equal(await logos.isVisible(), false);
  assert.equal(await own.locator(".icon, svg").first().isVisible(), true);
  await settled();
  await line("Add new").hover();
  await settled();
  await pictures("apps-lleno-encima");
  // Only its X takes an app out, of this workspace alone. The chip knows at once.
  await own.last().click({ position: { x: 60, y: 18 } });
  await own.last().getByRole("menuitem", { name: "Remove House" }).click();
  await waitFor(async () => (await own.count()) === 1, { message: "it is gone" });
  await waitFor(async () => (await lit(menu())) === "Add new", { message: "with none after it, the keys are on what adds" });
  await waitFor(async () => (await accountsOf("House")).every(({ workspaces }) => workspaces?.includes(app().id) === false), { message: "it is kept" });
  assert.equal((await accountsOf("House")).length, 1, "it is still connected");
  // With the last one, the same menu is the empty one.
  await own.getByRole("menuitem", { name: /^Remove / }).click();
  await menu().getByText("Bring your apps in").waitFor();
  await chip.getByText("Apps", { exact: true }).waitFor();
  assert.equal(await logos.isVisible(), false);
  await settled();
  await crew.window.mouse.move(2, 2);
  await line("Add new").hover();
  await settled();
  await pictures("apps-vacio-encima");
  await closeMenu();

  // With none on there is one thing to do. All of it with the keys.
  const { keyboard } = crew.window;
  // Out of the way: what opens under the pointer would be lit by it.
  await crew.window.mouse.move(2, 2);
  await chip.click();
  await menu().getByText("Bring your apps in").waitFor();
  await crew.window.mouse.move(2, 2);
  await settled();
  await pictures("apps-vacio-con-apps");
  await closeMenu();
  await chip.focus();
  await keyboard.press("Enter");
  await menu().getByText("Bring your apps in").waitFor();
  await waitFor(async () => (await lit(menu())) === "Add new", { message: "what there is to do is lit" });
  assert.deepEqual(await menu().getByRole("menuitem").allInnerTexts(), ["Add new"]);
  await keyboard.press("Enter");
  // What is connected is first, and then what there is to connect. Each says what a press does.
  const offered = () => adding().getByRole("menuitem").evaluateAll((all) => all.map((one) => one.ariaLabel ?? ""));
  const free = adding().getByRole("menuitem", { name: /^Add / });
  const isWriting = () => search().evaluate((field) => field === document.activeElement);
  await free.nth(1).waitFor();
  const [one, other, ...rest] = await offered();
  assert.match(one!, /^Add /);
  assert.match(other!, /^Add /);
  assert.equal(rest[0], "Connect Notion");
  assert.ok(rest.every((said) => !said.startsWith("Add")));
  await waitFor(isWriting, { message: "the keys are in the search" });
  const heads = async () => (await adding().innerText()).split("\n").filter((said) => said === "Already connected" || said === "All apps");
  assert.deepEqual(await heads(), ["Already connected", "All apps"]);
  await pictures("apps-mezcla");

  // Found by whose it is too.
  await keyboard.type("the hou");
  await waitFor(async () => (await lit(adding())) === "Add House, The house", { message: "it is found by its account" });
  assert.equal(await free.count(), 1);
  await waitFor(async () => (await heads()).join() === "Already connected", { message: "a group with nothing found goes with its head" });
  await search().fill("");
  const isLit = async (said: string) => (await lit(adding())) === said;
  await waitFor(async () => (await free.count()) === 2 && (await isLit(one!)), { message: "the first is lit" });

  // It goes to the workspace at once, the next is lit, and nothing else moves.
  await settled();
  const at = await adding().boundingBox();
  await keyboard.press("Enter");
  await waitFor(async () => (await free.count()) === 1 && (await isLit(other!)), { message: "the next one is lit" });
  await menu().getByText("Apps in this workspace").waitFor();
  const added = one!.slice("Add ".length, one!.indexOf(","));
  await menu().getByRole("menuitem", { name: `Remove ${added}`, exact: true }).waitFor();
  assert.equal(await own.count(), 1);
  await adding().locator(".apps-taken").waitFor({ state: "detached" });
  await settled();
  assert.deepEqual(await adding().boundingBox(), at);
  assert.equal(await isWriting(), true);
  await pictures("apps-anadida");

  // Taken out while what is beside is open, it is there again, and the keys do not leave the search.
  await menu().getByRole("menuitem", { name: `Remove ${added}`, exact: true }).click();
  await menu().getByText("Bring your apps in").waitFor();
  await waitFor(async () => (await free.count()) === 2, { message: "it can be added again" });
  assert.equal(await isWriting(), true);
  await crew.window.mouse.move(2, 2);
  await free.first().click();
  await waitFor(async () => (await free.count()) === 1 && (await own.count()) === 1, { message: "it is back" });
  await crew.window.mouse.move(2, 2);

  // Escape goes back to what opened it, with another line over it by now.
  await keyboard.press("Escape");
  await adding().waitFor({ state: "detached" });
  await waitFor(async () => (await lit(menu())) === "Add new", { message: "its line is lit" });
  await keyboard.press("ArrowUp");
  await waitFor(async () => (await lit(menu())) === `Remove ${added}`, { message: "its X is lit" });
  await keyboard.press("Enter");
  await menu().getByText("Bring your apps in").waitFor();
  await waitFor(async () => (await lit(menu())) === "Add new", { message: "there is one thing to do" });
  await keyboard.press("ArrowRight");
  await free.first().waitFor();
  assert.equal(await free.count(), 2);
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
  await waitFor(async () => (await own.count()) === 2, { message: "both are of this workspace" });
  await closeMenu();

  // Its page is one press away, from the title.
  await chip.click();
  await line("Manage connectors").click();
  await menu().waitFor({ state: "detached" });
  await connectorRow(crew, "House").waitFor();
});

/** Every place that what is beside had, frame by frame, while that was done. */
async function placesDuring(act: () => Promise<void>): Promise<string[]> {
  await adding().evaluate((list) => {
    const box = list.closest(".floats")!;
    const seen: string[] = [];
    const channel = new MessageChannel();
    const look = () => {
      const { left, top, width, height } = box.getBoundingClientRect();
      const now = box.isConnected ? [left, top, width, height].join(" ") : "gone";
      if (seen.at(-1) !== now) seen.push(now);
      frame = requestAnimationFrame(next);
    };
    // After what is placed in the frame has its place.
    const next = () => channel.port2.postMessage(0);
    channel.port1.onmessage = look;
    let frame = requestAnimationFrame(next);
    Object.assign(window, { placesSeen: () => (cancelAnimationFrame(frame), channel.port1.close(), seen) });
  });
  await act();
  await settled();
  return crew.window.evaluate(() => (window as unknown as { placesSeen: () => string[] }).placesSeen());
}

test("what there is to add opens with a press, and stays as it is whatever is done beside it", async () => {
  await crew.window.keyboard.press(`${MOD}+,`);
  await page().waitFor({ state: "detached" });
  const { keyboard, mouse } = crew.window;
  const chip = composer().getByRole("button", { name: "Apps", exact: true });
  const add = line("Add new");
  const isWriting = () => search().evaluate((field) => field === document.activeElement);
  await chip.click();
  await add.hover();
  await crew.window.waitForTimeout(500);
  assert.equal(await adding().count(), 0, "the pointer over it opens nothing");
  await line("Manage connectors").hover();
  await crew.window.getByText("Manage connectors", { exact: true }).waitFor();
  await add.click();
  await waitFor(isWriting, { message: "the keys are in the search" });
  assert.equal(await add.getAttribute("aria-expanded"), "true");
  await mouse.move(2, 2, { steps: 4 });
  await menu().locator("[data-app]").first().hover();
  await crew.window.waitForTimeout(500);
  assert.equal(await adding().count(), 1, "the pointer away from it closes nothing");

  // From some apps to none and back: the chip and the menu change their size, and this does not notice.
  await keyboard.type("o");
  await settled();
  const [at, foot] = [await adding().evaluate((list) => list.closest(".floats")!.getBoundingClientRect().toJSON()), await add.boundingBox()];
  const taken = await placesDuring(async () => {
    for (let left = await menu().locator("[data-x]").count(); left > 0; left--) {
      await menu().locator("[data-x]").first().click();
      await waitFor(async () => (await menu().locator("[data-x]").count()) === left - 1, { message: "it goes" });
    }
    await menu().getByText("Bring your apps in").waitFor();
  });
  assert.deepEqual(taken, [[at.left, at.top, at.width, at.height].join(" ")], "it does not move as the last one goes");
  assert.equal((await add.boundingBox())!.y, foot!.y, "Add new is where it was");
  assert.equal(await line("Manage connectors").count(), 0);
  const given = await placesDuring(async () => {
    await adding().getByRole("menuitem", { name: /^Add / }).first().click();
    await menu().getByText("Apps in this workspace").waitFor();
  });
  assert.deepEqual(given, taken, "nor as the first one comes");
  assert.equal((await add.boundingBox())!.y, foot!.y);
  assert.equal(await search().inputValue(), "o");
  assert.equal(await isWriting(), true);
  await pictures("apps-panel");

  // Each way out.
  await add.click();
  await adding().waitFor({ state: "detached" });
  assert.equal(await menu().count(), 1, "a second press closes only that");
  await add.click();
  await waitFor(isWriting, { message: "the keys are in the search again" });
  await keyboard.press("Escape");
  await adding().waitFor({ state: "detached" });
  await waitFor(async () => (await lit(menu())) === "Add new", { message: "the keys are back in what opened it" });
  await keyboard.press("Escape");
  await menu().waitFor({ state: "detached" });
  await chip.click();
  await add.click();
  await adding().waitFor();
  await mouse.click(2, 300);
  await menu().waitFor({ state: "detached" });
  assert.equal(await adding().count(), 0, "a press outside closes both");

  // As it was.
  await chip.click();
  await add.click();
  const free = adding().getByRole("menuitem", { name: /^Add / });
  await waitFor(isWriting, { message: "it is open" });
  for (let left = await free.count(); left > 0; left--) {
    await free.first().click();
    await waitFor(async () => (await free.count()) === left - 1, { message: "it is back" });
  }
  await closeMenu();
  await openConnectors(crew);
});

test("an app that could not be taken out is back in its place, and says so", async () => {
  let full = true;
  await crew.window.routeWebSocket(/127\.0\.0\.1/, (socket) => {
    const up = socket.connectToServer();
    socket.onMessage((message) => {
      const asked = full && typeof message === "string" && message.includes("account_workspaces_set") ? (JSON.parse(message) as { id: number }) : null;
      if (asked) socket.send(JSON.stringify({ id: asked.id, ok: false, error: "The disk is full" }));
      else up.send(message);
    });
  });
  await crew.window.reload();
  // It opens where it was, and hears the keys from then on.
  await page().waitFor();
  await crew.window.keyboard.press(`${MOD}+,`);
  await page().waitFor({ state: "detached" });
  await composer().getByRole("button", { name: "Apps", exact: true }).click();
  const house = menu().locator("[data-app]").filter({ hasText: "House" });
  await house.getByRole("menuitem", { name: "Remove House" }).click();
  await house.getByRole("alert").getByText("Could not remove").waitFor();
  await settled();
  await pictures("apps-falla");
  assert.equal(await menu().locator("[data-app]").count(), 2);
  full = false;
  // Gone to from the composer, it is the composer that is come back to.
  await line("Manage connectors").click();
  await menu().waitFor({ state: "detached" });
  await page().getByRole("heading", { name: "Connectors", exact: true }).waitFor();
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
  const chip = composer().getByRole("button", { name: "Apps", exact: true });
  await chip.click();
  await menu().getByRole("menuitem", { name: "Remove Notion, ben@fieldnotes.example" }).waitFor();
  await menu().getByText("ben@fieldnotes.example").waitFor();
  // One logo for both, though they were connected with the chip not knowing.
  const logos = chip.locator(".apps-logo");
  await waitFor(async () => (await logos.count()) === 1, { message: "the open chip has it, and none for those with no logo" });
  await pictures("apps-cuentas");
  // An app that has one is not offered, but it is found, for one account more. Connected, it is with the rest and the menus stay.
  await line("Add new").click();
  await adding().getByRole("menuitem", { name: "Connect Linear" }).waitFor();
  const again = adding().getByRole("menuitem", { name: "Connect Notion", exact: true });
  assert.equal(await again.count(), 0);
  await crew.window.keyboard.type("notion");
  await again.waitFor();
  await pictures("apps-otra-cuenta");
  notes.who = "cam@fieldnotes.example";
  const third = await pageOpenedBy(crew, () => again.click());
  await again.getByText("Finish in your browser").waitFor();
  await decide(third, true);
  await menu().getByRole("menuitem", { name: "Remove Notion, cam@fieldnotes.example" }).waitFor();
  await again.waitFor({ state: "detached" });
  await search().waitFor();
  await closeMenu();

  // Over three, how many more there are. The one with no logo is not counted.
  const more: Connector[] = [];
  for (const name of ["Zine", "Linear", "Stripe", "Airtable"]) {
    const made = await crew.request<Connector>("connector_add", { registryName: null, builtin: null, url: `${notes.url}?${name}`, name });
    more.push(made);
    const signing = await crew.request<SignIn>("connector_connect", { connectorId: made.id, accountId: null, label: null, loginHint: null, workspaces: [app().id] });
    await crew.request("vault_callback", { state: signing.state, url: (await fetch(signing.authUrl, { redirect: "manual" })).headers.get("location") });
  }
  await chip.click();
  await chip.getByText("+1", { exact: true }).waitFor();
  assert.equal(await logos.count(), 3);
  // Side by side while they fit. With no room, one that does not fit is left out, never cut, and +N goes with it.
  const seen = () =>
    chip.evaluate((one) => {
      const row = one.querySelector(".apps-logos")!;
      const clip = row.getBoundingClientRect();
      const inside = (box: DOMRect) => box.width > 0 && box.left >= clip.left - 0.5 && box.right <= clip.right + 0.5 && box.top >= clip.top - 0.5 && box.bottom <= clip.bottom + 0.5;
      const boxes = [...row.querySelectorAll(".apps-logo")].map((logo) => logo.getBoundingClientRect());
      const drawn = boxes.filter(inside);
      const cuts = (box: DOMRect) => {
        const wide = Math.min(box.right, clip.right) - Math.max(box.left, clip.left);
        const high = Math.min(box.bottom, clip.bottom) - Math.max(box.top, clip.top);
        return wide > 0.5 && high > 0.5 && !inside(box);
      };
      const more = row.querySelector(".apps-more")?.getBoundingClientRect();
      return {
        apart: drawn.length >= 2 ? drawn[1]!.left - drawn[0]!.left : null,
        cut: boxes.filter(cuts).length + (more && cuts(more) ? 1 : 0),
        hidden: boxes.length - drawn.length,
        more: Boolean(more && inside(more)),
        whole: one.scrollWidth <= one.clientWidth,
      };
    });
  await chip.evaluate((one) => (one.parentElement!.style.width = "300px"));
  await waitFor(async () => {
    const now = await seen();
    return now.apart !== null && Math.abs(now.apart - 23) <= 0.5 && now.cut === 0 && now.whole && !(now.hidden > 0 && now.more);
  }, { message: "they are side by side" });
  await chip.evaluate((one) => (one.parentElement!.style.width = "150px"));
  await waitFor(async () => {
    const now = await seen();
    return now.cut === 0 && now.whole && (now.apart === null || Math.abs(now.apart - 23) <= 0.5) && !(now.hidden > 0 && now.more);
  }, { message: "what does not fit is left out" });
  await chip.evaluate((one) => (one.parentElement!.style.width = ""));
  await settled();
  await pictures("apps-mas");
  await closeMenu();
  for (const { id } of more) await crew.request("connector_remove", { connectorId: id });

  notes.signOut();
  const held = (await connectorsOf(crew)).find(({ id }) => id === own)!.accounts.find(({ identity }) => identity?.startsWith("ben"))!;
  await crew.request("account_refresh", { accountId: held.id }).catch(() => {});
  await chip.click();
  const mend = menu().getByRole("menuitem", { name: "Sign in: Notion, ben@fieldnotes.example" });
  await mend.waitFor();
  await pictures("apps-caducada");
  // It can be taken out as it is, and added back.
  await menu().getByRole("menuitem", { name: "Remove Notion, ben@fieldnotes.example" }).click();
  await mend.waitFor({ state: "detached" });
  await line("Add new").click();
  await adding().getByRole("menuitem", { name: "Add Notion, ben@fieldnotes.example" }).click();
  await mend.waitFor();
  await crew.window.keyboard.press("Escape");
  await adding().waitFor({ state: "detached" });
  const opened = await pageOpenedBy(crew, () => mend.click());
  await menu().getByText("Finish in your browser").waitFor();
  await menu().getByRole("menuitem", { name: "Cancel Notion" }).waitFor();
  await decide(opened, true);
  await menu().getByText("Finish in your browser").waitFor({ state: "detached" });
  await mend.waitFor({ state: "detached" });
  await menu().getByRole("menuitem", { name: "Remove Notion, ben@fieldnotes.example" }).waitFor();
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
    await account("ana@").getByRole("button", { name: /^Workspaces of/ }).waitFor();
    await back();
    await crew.window.keyboard.press("Escape");

    // A chat of that machine has the same.
    const folder = await crew.makeRepo("orchard");
    const orchard = await openFolder(vega, folder, "Orchard");
    await remoteRequest(vega, "session_create", { workspaceId: orchard, kind: "terminal", name: "Pruning", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
    await crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Pruning", exact: true }).click();
    await composer().getByRole("button", { name: "Apps", exact: true }).click();
    await waitFor(async () => (await menu().locator("[data-app]").count()) === 2, { message: "both are there" });
    await menu().getByRole("menuitem", { name: "Remove Diary" }).click();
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
