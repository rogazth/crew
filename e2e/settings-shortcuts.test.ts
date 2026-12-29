// Settings, Shortcuts: what the app does with the keys, others for one of them, and the way back.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { openConnectors, sections, settings } from "./connectors.ts";
import { launchCrew, MOD, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
  await openConnectors(crew);
  await sections(crew).getByRole("button", { name: "Shortcuts", exact: true }).click();
  await settings(crew).getByRole("heading", { name: "Shortcuts", level: 1 }).waitFor();
});

after(() => crew?.close());

const button = (name: string) => settings(crew).getByRole("button", { name, exact: true });
const row = (name: string) => settings(crew).getByRole("listitem").filter({ has: crew.window.getByRole("button", { name: `Change ${name}`, exact: true }) });
const caps = (name: string) => row(name).locator("kbd kbd").allTextContents();
const press = (chord: string) => crew.window.keyboard.press(chord);

test("the keys that come next are its own, and nothing else in the window hears them", async () => {
  await button("Change Print").click();
  await press("j");
  await row("Print").getByText(/^Add /).waitFor();
  await press("Escape");
  assert.equal((await caps("Print")).at(-1), "P");
  await press("Enter");
  // What shows or hides the sidebar, but for the Shift.
  await press(`${MOD}+Shift+KeyB`);
  assert.equal((await caps("Print")).at(-1), "B");
  await button("Reset Print").click();
  assert.equal((await caps("Print")).at(-1), "P");
  await button("Reset all").waitFor({ state: "hidden" });
});

test("keys that are another's say whose, and are taken only when told", async () => {
  await button("Change Print").click();
  await press(`${MOD}+KeyK`);
  await row("Print").getByText("Used by Search", { exact: true }).waitFor();
  assert.equal(await crew.window.getByRole("dialog", { name: "Search" }).count(), 0);
  await press("Escape");
  assert.equal((await caps("Print")).at(-1), "P");
  await press("Enter");
  await press(`${MOD}+KeyK`);
  await button("Use here").click();
  assert.equal((await caps("Print")).at(-1), "K");
  assert.deepEqual(await caps("Search"), []);
  // Copying is the text's.
  await button("Change Print").click();
  await press(`${MOD}+KeyC`);
  await row("Print").getByText("Used by Copy", { exact: true }).waitFor();
  assert.equal(await button("Use here").count(), 0);
  await button("Cancel").click();
  await button("Reset all").click();
  assert.equal((await caps("Search")).at(-1), "K");
  await button("Reset all").waitFor({ state: "hidden" });
});

test("one is found by its name or its keys", async () => {
  const field = settings(crew).getByRole("textbox", { name: "Search shortcuts" });
  const all = await settings(crew).getByRole("listitem").count();
  await field.fill("reopen");
  await waitFor(async () => (await settings(crew).getByRole("listitem").count()) === 1, { message: "only that one" });
  await field.fill("f8");
  await button("Change Go to the notices").waitFor();
  await field.press("Escape");
  await waitFor(async () => (await settings(crew).getByRole("listitem").count()) === all, { message: "all of them again" });
});
