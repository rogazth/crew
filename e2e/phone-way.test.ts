// The screens of a phone are one pile, with one way back: the button, which is the browser's own going back. What is under is as it was left,
// titles do not change their place, and one gives its place to another without anything being laid out again.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import type { Connector, SignIn } from "../src/lib/protocol.ts";
import type { Session } from "../src/lib/types.ts";
import { allowFakes } from "./connectors.ts";
import { fakeConnector, type FakeConnector } from "./fakeConnector.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";

let crew: Crew;
let opened: Phone;
let phone: Page;
let notes: FakeConnector;
const names = Array.from({ length: 24 }, (_, at) => `Service ${String(at + 1).padStart(2, "0")}`);

before(async () => {
  notes = await fakeConnector();
  allowFakes();
  crew = await launchCrew({ repos: ["app"] });
  const workspaceId = crew.workspaces[0]!.id;
  await crew.request<Session>("session_create", { workspaceId, kind: "terminal", name: "Trips", provider: "claude", model: "", description: "", autonomy: "auto", worktree: null });
  for (const name of names) await crew.request("process_create", { workspaceId, name, command: "true", cwd: "", env: {}, autoRestart: false });
  const { id: connectorId } = await crew.request<Connector>("connector_add", { registryName: null, builtin: null, url: notes.url, name: "Notes" });
  const { state, authUrl } = await crew.request<SignIn>("connector_connect", { connectorId, accountId: null, label: null, loginHint: null, workspaces: [workspaceId] });
  await crew.request("vault_callback", { state, url: (await fetch(authUrl, { redirect: "manual" })).headers.get("location") });
  opened = await openPhone(crew);
  phone = opened.page;
  await side().getByRole("button", { name: "Trips", exact: true }).waitFor();
});

after(async () => {
  await opened?.close();
  await crew?.close();
  await notes?.close();
});

const side = () => phone.getByRole("complementary", { name: "Sidebar" });
const sections = () => phone.getByRole("navigation", { name: "Settings" });
const button = (name: string) => phone.getByRole("button", { name, exact: true });
/** That of the screen in front: as one goes and the other comes, both are seen. */
const back = () => phone.locator("button.phone-back:not([inert] *)").filter({ visible: true }).tap();
const inSide = (name: string) => side().getByRole("button", { name, exact: true }).tap();

type Kept = { way: { screen: { on: string; section?: string | null; tab?: { key: string }; inside?: unknown } }[] };
const way = () => phone.evaluate(() => (history.state as Kept).way.map(({ screen }) => [screen.on, screen.section, screen.tab?.key, screen.inside && "inside"].filter(Boolean).join(" ")));
const wayIs = async (...steps: string[]) => {
  let last: string[] = [];
  await waitFor(async () => (last = await way()).join() === steps.join(), { message: `the way is ${steps.join(" > ")}` }).catch((error: unknown) => {
    throw new Error(`${String(error)}, and it is ${last.join(" > ")}`);
  });
  // It is still.
  await phone.waitForTimeout(500);
};
const photo = async (name: string) => {
  const into = process.env.E2E_SHOTS;
  if (!into) return;
  mkdirSync(into, { recursive: true });
  await phone.screenshot({ path: path.join(into, `${name}.png`) });
};

/** Where the title in front is. */
const title = () =>
  phone.evaluate(() => {
    const seen = [...document.querySelectorAll("h1")].filter((one) => {
      const { left, width } = one.getBoundingClientRect();
      return one.checkVisibility({ visibilityProperty: true }) && document.elementFromPoint(left + Math.min(width, 20) / 2, one.getBoundingClientRect().top + 5)?.closest("h1") === one;
    });
    return seen.map((one) => `${one.textContent} ${Math.round(one.getBoundingClientRect().left)},${Math.round(one.getBoundingClientRect().top)}`);
  });

test("a page whose code is still coming has its title", async () => {
  let letGo = () => {};
  const held = new Promise<void>((go) => (letGo = go));
  // Of its own, with nothing read ahead.
  const context = await phone.context().browser()!.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block", extraHTTPHeaders: { "tailscale-user-login": "me@example.com" } });
  try {
    const other = await context.newPage();
    let asked = false;
    await context.route(/\/Files-[^/]*\.js/, async (route) => {
      asked = true;
      await held;
      await route.continue();
    });
    await other.goto(phone.url());
    await other.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "New", exact: true }).tap();
    await other.getByRole("menuitem", { name: "New tab" }).tap();
    await other.getByRole("toolbar", { name: "Open" }).getByRole("button", { name: "Files" }).tap();
    await other.getByRole("heading", { name: "Files", level: 1 }).waitFor();
    assert.ok(asked, "its code was asked for");
    assert.equal(await other.getByRole("tabpanel").locator("input").count(), 0, "and has not come");
    letGo();
    await other.getByRole("tabpanel").locator("input").first().waitFor();
  } finally {
    letGo();
    await context.close();
  }
});

test("files take the place of the new tab they were opened from", async () => {
  await inSide("New");
  await phone.getByRole("menuitem", { name: "New tab" }).tap();
  await wayIs("list", "page new");
  await phone.getByRole("toolbar", { name: "Open" }).getByRole("button", { name: "Files" }).tap();
  await phone.getByRole("heading", { name: "Files", level: 1 }).waitFor();
  await phone.waitForTimeout(500);
  await photo("files");
  await wayIs("list", "page files");
  await back();
  await wayIs("list");
});

test("every title is in the same place, under one way back", async () => {
  const places = new Set<string>();
  const look = async (name: string) => {
    await waitFor(async () => (await title()).some((one) => one.startsWith(`${name} `)), { message: `${name} is in front` });
    await phone.waitForTimeout(500);
    const [only, ...more] = await title();
    assert.deepEqual(more, [], `${name}: one title`);
    places.add(only!.slice(name.length + 1));
    assert.equal(await phone.getByRole("button", { name: "Back", exact: true }).filter({ visible: true }).count(), 1, `${name}: one way back`);
    await photo(name.toLowerCase());
  };
  for (const name of ["Library", "Routines", "Services"]) {
    await inSide(name);
    await look(name);
    await back();
    await wayIs("list");
  }
  await inSide("Settings");
  await look("Settings");
  for (const name of ["Connectors", "Devices", "Providers"]) {
    await sections().getByRole("button", { name, exact: true }).tap();
    await look(name);
    await back();
    await wayIs("list", "settings");
  }
  await back();
  await wayIs("list");
  assert.equal(places.size, 1, `one place: ${[...places].join(" and ")}`);
});

test("a service goes back to Services, as it was scrolled, and that to the list", async () => {
  await inSide("Services");
  const last = button(names.at(-1)!).or(phone.getByRole("link", { name: names.at(-1)! })).first();
  await last.scrollIntoViewIfNeeded();
  await phone.waitForTimeout(300);
  const top = () => last.evaluate((one) => Math.round(one.getBoundingClientRect().top));
  const was = await top();
  await last.tap();
  await phone.getByRole("heading", { name: names.at(-1)!, level: 1 }).waitFor();
  await wayIs("list", "page place:services", "page place:services inside");
  assert.equal(await phone.locator(".win-main").getByRole("button", { name: /^(Back|Services)$/ }).filter({ visible: true }).count(), 1, "one way back");
  await photo("service");
  await back();
  await wayIs("list", "page place:services");
  assert.ok(Math.abs((await top()) - was) <= 1, `it was at ${was}, and is at ${await top()}`);
  await back();
  await wayIs("list");
});

test("what was changed and not saved is asked about before it is left", async () => {
  await inSide("Services");
  await button(names[0]!).first().tap();
  const name = phone.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Another name");
  await back();
  const question = phone.getByText("Discard your changes?", { exact: true });
  await question.waitFor();
  await button("Discard").tap();
  await question.waitFor({ state: "hidden" });
  await phone.waitForTimeout(500);
  if ((await way()).length === 3) await back();
  await wayIs("list", "page place:services");
  await back();
  await wayIs("list");
});

const spaceSections = () => phone.getByRole("navigation", { name: "Workspace settings" });
const inSpace = async (name: string) => {
  await spaceSections().getByRole("button", { name, exact: true }).tap();
  await phone.getByRole("heading", { name, level: 1 }).waitFor();
};

test("a workspace's settings are screens as the app's own are, each under the one way back", async () => {
  await inSide("Workspace settings");
  await wayIs("list", "settings");
  const places = new Set((await title()).map((one) => one.split(" ").at(-1)));
  await photo("workspace-settings");
  for (const name of ["General", "Context", "Connectors", "Rules", "Machines"]) {
    await inSpace(name);
    await wayIs("list", "settings", `settings ${name.toLowerCase()}`);
    const [only, ...more] = await title();
    assert.deepEqual([only!.startsWith(name), more], [true, []]);
    places.add(only!.split(" ").at(-1));
    assert.equal(await phone.getByRole("dialog").count(), 0, "it is no drawer");
    assert.equal(await phone.getByRole("button", { name: /^Back/ }).filter({ visible: true }).count(), 1, `${name}: one way back`);
    await photo(`workspace-${name.toLowerCase()}`);
    await back();
    await wayIs("list", "settings");
  }
  assert.equal(places.size, 1, `every title is in one place: ${[...places].join(" and ")}`);
  await back();
  await wayIs("list");
});

test("what is open inside a section of them is a screen of its own, however far in", async () => {
  await inSide("Workspace settings");
  await inSpace("Context");
  await button("Add").tap();
  await phone.getByRole("menuitem", { name: /repository/i }).or(phone.getByRole("option", { name: /repository/i })).first().tap();
  await phone.getByRole("heading", { name: "Add repository", level: 1 }).waitFor();
  await wayIs("list", "settings", "settings context", "settings context inside");
  await back();
  await phone.getByRole("heading", { name: "Context", level: 1 }).waitFor();
  await wayIs("list", "settings", "settings context");
  await back();
  await back();
  await wayIs("list");
});

test("what is typed there and not saved is asked about, by the button and by the phone's own way back", async () => {
  await inSide("Workspace settings");
  await inSpace("General");
  const name = phone.getByRole("textbox", { name: "Name", exact: true });
  const was = await name.inputValue();
  const question = phone.getByRole("alertdialog", { name: "Discard changes?" });
  await name.fill("Another name");
  await back();
  await question.waitFor();
  await phone.waitForTimeout(500);
  await photo("workspace-discard");
  await button("Keep editing").tap();
  await question.waitFor({ state: "hidden" });
  assert.equal(await name.inputValue(), "Another name");
  await phone.evaluate(() => history.back());
  await question.waitFor();
  await phone.waitForTimeout(500);
  await button("Discard").tap();
  await wayIs("list", "settings");
  await inSpace("General");
  assert.equal(await name.inputValue(), was, "it was let go of");
  // Loaded again, it is where it was.
  await phone.reload();
  await phone.getByRole("heading", { name: "General", level: 1 }).waitFor();
  await wayIs("list", "settings", "settings general");
  await back();
  await wayIs("list", "settings");
  await back();
  await wayIs("list");
});

test("a new connector is got for a workspace in the app's settings, and going back is to the workspace's", async () => {
  await inSide("Workspace settings");
  await inSpace("Connectors");
  // Every one there is is in it already, so Add is of a new one.
  await button("Add").tap();
  await wayIs("list", "settings", "settings connectors", "settings connectors");
  await back();
  await phone.getByRole("main", { name: "Workspace settings" }).waitFor();
  await wayIs("list", "settings", "settings connectors");
  await back();
  await back();
  await wayIs("list");
});

test("a workspace deleted from its settings leaves the person at the list", async () => {
  await crew.request("workspace_create", { name: "To delete", path: await crew.makeRepo("to-delete") });
  await side().getByRole("button", { name: /^app/ }).first().tap();
  await phone.getByRole("dialog").or(phone.getByRole("menu")).getByText("To delete", { exact: true }).tap();
  await inSide("Workspace settings");
  await inSpace("General");
  await button("Delete workspace").tap();
  await button("Delete").tap();
  await wayIs("list");
  await phone.getByRole("main", { name: "Workspace settings" }).waitFor({ state: "detached" });
  assert.deepEqual(opened.errors, []);
});

test("what was typed in a chat is there after going back, and what is opened from it goes back to it", async () => {
  await inSide("Trips");
  const field = phone.getByRole("textbox").filter({ visible: true }).last();
  await field.tap();
  await phone.keyboard.type("Not sent yet");
  await back();
  await wayIs("list");
  await inSide("Trips");
  await waitFor(async () => (await field.textContent())?.includes("Not sent yet") === true, { message: "it is still typed" });
  await phone.evaluate(() => (document.activeElement as HTMLElement).blur());
  await phone.locator(".win-main").getByRole("button", { name: /^(Apps|Connectors|Notes)/ }).last().tap();
  await phone.waitForTimeout(700);
  await phone.locator('[aria-label="Manage connectors"]').tap();
  await waitFor(async () => (await way()).at(-1)!.startsWith("settings "), { message: "a section of the settings is over the chat" });
  await phone.waitForTimeout(500);
  await back();
  await phone.waitForTimeout(500);
  const [list, chat, ...more] = await way();
  assert.deepEqual([list, chat?.startsWith("page session:"), more], ["list", true, []]);
  assert.ok((await field.textContent())?.includes("Not sent yet"));
  await back();
  await wayIs("list");
});

type Moved = { css: string[]; own: string[]; length: number[] };
/** What moves of the screens while something is pressed. */
async function watch(press: () => Promise<unknown>): Promise<Moved> {
  await phone.evaluate(() => {
    const moved: Moved = { css: [], own: [], length: [] };
    const screens = ".win-side, .win-main, .win-settings, .win-turn > *, .win-main > *, .win-settings > *, .phone-dim";
    const run = ({ target, propertyName }: TransitionEvent) => {
      if ((target as Element).matches(screens)) moved.css.push(propertyName);
    };
    document.addEventListener("transitionrun", run, true);
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, timing) {
      if (this.matches(screens)) {
        moved.own.push(...Object.keys(frames as object));
        moved.length.push((timing as KeyframeAnimationOptions).duration as number);
      }
      return animate.call(this, frames, timing);
    };
    (window as unknown as { moved: () => Moved }).moved = () => {
      document.removeEventListener("transitionrun", run, true);
      Element.prototype.animate = animate;
      return moved;
    };
  });
  await press();
  await phone.waitForTimeout(900);
  return phone.evaluate(() => (window as unknown as { moved: () => Moved }).moved());
}

test("one screen goes over another, which darkens, by where they are drawn alone", async () => {
  for (const [what, press] of [
    ["the list to Services", () => inSide("Services")],
    ["into a service", () => button(names[0]!).first().tap()],
    ["back to Services", back],
    ["back to the list", back],
    ["to the settings", () => inSide("Settings")],
    ["to a section", () => sections().getByRole("button", { name: "Devices", exact: true }).tap()],
    ["back to the settings", back],
    ["back from them", back],
  ] as const) {
    const { css, own, length } = await watch(press);
    assert.deepEqual([css.filter((one) => one !== "visibility"), own.toSorted(), [...new Set(length)]], [[], ["opacity", "transform", "transform"], [420]], what);
    assert.equal(await phone.locator("[data-pass], [data-copy], .phone-dim").count(), 0, `${what}: nothing is left of it`);
  }
  await wayIs("list");
});

test("nothing moves for who asked for less of it, nor when the phone moved it itself", async () => {
  const still = async (what: string, press: () => Promise<unknown>) => {
    const { css, own } = await watch(press);
    assert.deepEqual([css.filter((one) => one !== "visibility"), own], [[], []], what);
  };
  await phone.emulateMedia({ reducedMotion: "reduce" });
  await still("the list to Services", () => inSide("Services"));
  await still("Services to one", () => button(names[0]!).first().tap());
  await phone.emulateMedia({ reducedMotion: null });
  // As a swipe from the edge ends: the finger went down there, the phone keeps it, and the history goes back with nothing pressed.
  const swipe = async () => {
    const hand = await phone.context().newCDPSession(phone);
    await hand.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 4, y: 500 }] });
    await hand.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await phone.evaluate(() => history.back());
  };
  await still("a swipe to Services", swipe);
  await wayIs("list", "page place:services");
  await still("a swipe to the list", swipe);
  await wayIs("list");
  assert.deepEqual(opened.errors, []);
});

test("a long name has two lines under the way back, and a short one stays where it was", async () => {
  const name = `Watches ${"everything that comes in ".repeat(6)}`.trim();
  await crew.request("process_create", { workspaceId: crew.workspaces[0]!.id, name, command: "true", cwd: "", env: {}, autoRestart: false });
  const lines = async (of: string) => {
    await button(of).first().tap();
    const heading = phone.getByRole("heading", { name: of, level: 1 });
    await heading.waitFor();
    await phone.waitForTimeout(500);
    await photo(of.slice(0, 10));
    const found = await heading.evaluate((one) => ({ lines: Math.round(one.clientHeight / parseFloat(getComputedStyle(one).lineHeight)), cut: one.scrollHeight > one.clientHeight + 1 }));
    await back();
    await wayIs("list", "page place:services");
    return found;
  };
  await inSide("Services");
  assert.deepEqual(await lines(name), { lines: 2, cut: true });
  assert.deepEqual(await lines(names[0]!), { lines: 1, cut: false });
  await back();
  await wayIs("list");
});

test("a file of the Library is not offered beside: there is one side", async () => {
  await inSide("Library");
  const choosing = phone.waitForEvent("filechooser");
  await button("Add").first().tap();
  await phone.getByRole("menuitem", { name: /file/i }).first().tap();
  await (await choosing).setFiles({ name: "guests.csv", mimeType: "text/csv", buffer: Buffer.from("Name,Coming\nMarta,yes\n") });
  await button("Open guests.csv").first().tap();
  await phone.getByRole("heading", { name: "guests.csv", level: 1 }).waitFor();
  await button("More").filter({ visible: true }).last().tap();
  await phone.getByRole("menuitem", { name: "Copy path" }).waitFor();
  await photo("file-menu");
  assert.equal(await phone.getByRole("menuitem", { name: "Open beside" }).count(), 0);
});
