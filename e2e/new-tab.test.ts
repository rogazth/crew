// The right side's new tab against the real daemon: what was closed last is found there, and opens on that side in its place.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
});

after(async () => {
  await crew?.close();
});

const row = (name: string) => crew.window.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name, exact: true });
const page = () => crew.window.getByRole("tabpanel", { name: "Open tab on the right side" });
const recent = () => page().getByRole("group", { name: "Recent" }).getByRole("option");
const field = () => page().getByRole("combobox", { name: "Search chats and places" });
const focused = () => field().evaluate((input) => input === document.activeElement);
const strip = (name: string) =>
  crew.window
    .getByRole("tablist", { name, exact: true })
    .getByRole("tab")
    .evaluateAll((tabs: HTMLElement[]) => tabs.map((tab) => (tab.ariaSelected === "true" ? `[${tab.title}]` : tab.title)).join(" "));
const stripIs = (name: string, said: string) => waitFor(async () => (await strip(name)) === said, { message: `"${name}" is "${said}"` });
const makeSession = (name: string) =>
  crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "terminal", name, provider: "claude", model: "", description: "", autonomy: "full", worktree: null });

test("a chat that was closed is the first of the recent ones, also after a reload, and opens on the right", async () => {
  for (const name of ["Alpha", "Beta"]) await makeSession(name);
  await row("Alpha").click();
  await stripIs("Tabs", "[Alpha]");
  // Open, it is not offered.
  await waitFor(async () => (await recent().allInnerTexts()).join() === "Beta", { message: "only the other chat is offered" });

  await crew.window.keyboard.press(`${MOD}+w`);
  await stripIs("Tabs", "[New tab]");
  await crew.reload();
  await waitFor(async () => (await recent().allInnerTexts()).join() === "Alpha,Beta", { message: "the one that was closed comes first" });
  assert.equal(await focused(), false);

  // It is the open tab already: pressing it, or asking for it, is wanting to type in it.
  const blank = crew.window.getByRole("tablist", { name: "Right side tabs" }).getByRole("tab", { name: "New tab" });
  await blank.click();
  await waitFor(focused, { message: "a press on its tab goes to the field" });
  await field().evaluate((input) => (input as HTMLInputElement).blur());
  await crew.window.keyboard.press(`${MOD}+t`);
  await waitFor(focused, { message: "asking for it again goes to the field" });

  await recent().first().click();
  await stripIs("Right side tabs", "[Alpha]");
  await stripIs("Tabs", "[New tab]");
});

test("the field finds a chat or a place by name, and the keys open it", async () => {
  await crew.window.getByRole("tablist", { name: "Right side tabs" }).getByRole("tab", { name: "Alpha" }).click();
  await crew.window.keyboard.press(`${MOD}+t`);
  await stripIs("Right side tabs", "Alpha [New tab]");
  await waitFor(focused, { message: "the field takes the focus" });

  await crew.window.keyboard.type("nothing like it");
  await page().getByText("No chat or place is called that").waitFor();
  await crew.window.keyboard.press("Escape");
  assert.equal(await field().inputValue(), "");

  await crew.window.keyboard.type("routi");
  await page().getByRole("option", { name: "Routines", selected: true }).waitFor();
  await crew.window.keyboard.press("Enter");
  await stripIs("Right side tabs", "Alpha [Routines]");
});
