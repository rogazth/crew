// The first time a dialog is opened after a reload it comes as every other time: its code may have come just then, and it is open from the moment it
// is there.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { launchCrew, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
  crew.window.setDefaultTimeout(15_000);
  await crew.request("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name: "Ada", provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
});
after(() => crew?.close());

const sidebar = () => crew.window.getByRole("complementary", { name: "Sidebar" });
const fromSearch = (line: string) => async () => {
  await crew.window.keyboard.press(`${MOD}+k`);
  await crew.window.getByRole("dialog", { name: "Search" }).getByRole("option", { name: line, exact: true }).click();
};

/** The dialogs that come from their starting style, which is what they fade in from: each by its name, once for each time. The window of a test is
 *  hidden, and the frames of a fade are not to be counted on there. */
type Watched = { came: string[] };
const watch = () =>
  crew.window.evaluate(() => {
    const came = ((window as unknown as Watched).came = [] as string[]);
    // A card and what holds it come in changes of their own.
    const seen = new WeakSet<Element>();
    new MutationObserver((changes) => {
      for (const node of changes.flatMap(({ addedNodes }) => [...addedNodes])) {
        if (!(node instanceof HTMLElement)) continue;
        for (const from of [node, ...node.querySelectorAll<HTMLElement>("[data-starting-style]")]) {
          if (!from.matches("[data-open][data-starting-style]")) continue;
          // The card, or what holds it.
          const card = from.matches("[role=dialog]") ? from : from.querySelector(":scope > [role=dialog]");
          if (!card?.ariaLabel || seen.has(card)) continue;
          seen.add(card);
          came.push(card.ariaLabel);
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
const came = () => crew.window.evaluate(() => (window as unknown as Watched).came);

for (const [name, open] of [
  ["New bot", async () => {
    await sidebar().getByRole("button", { name: "New", exact: true }).click();
    await crew.window.getByRole("menuitem", { name: "New bot" }).click();
  }],
  ["New routine", fromSearch("New routine")],
  ["New workspace", fromSearch("New workspace")],
  ["Ada, settings", async () => {
    if (!(await crew.window.getByRole("button", { name: "Profile" }).count())) await sidebar().getByRole("button", { name: /^Ada/ }).first().click();
    await crew.window.getByRole("button", { name: "Profile" }).first().click();
  }],
  ["Workspace settings", () => sidebar().getByRole("button", { name: "Workspace settings" }).click()],
  ["Search", () => crew.window.keyboard.press(`${MOD}+k`)],
] as const) {
  test(`${name} fades in the first time as the second`, async () => {
    // Not what a test before this one left open.
    await crew.window.evaluate(() => sessionStorage.clear());
    await crew.reload();
    await sidebar().getByRole("button", { name: /^Ada/ }).first().waitFor();
    await watch();
    for (const time of [1, 2]) {
      await open();
      await crew.window.locator(`[role=dialog][aria-label="${name}"][data-open]`).waitFor();
      await waitFor(async () => (await came()).filter((one) => one === name).length === time, { message: `time ${time}: it comes from its starting style`, timeout: 3000 });
      await crew.window.keyboard.press("Escape");
      await crew.window.locator(`[role=dialog][aria-label="${name}"]`).waitFor({ state: "detached" });
    }
    assert.equal((await came()).filter((one) => one === name).length, 2);
  });
}
