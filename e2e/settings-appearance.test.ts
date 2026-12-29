// Settings, Appearance: the theme turns the window at once, and what is chosen for chats and terminals shows in the sample, or in what chooses it.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { openConnectors, sections, settings } from "./connectors.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
  // Its own, which Playwright holds light.
  await crew.window.emulateMedia({ colorScheme: null });
  await openConnectors(crew);
  await sections(crew).getByRole("button", { name: "Appearance", exact: true }).click();
  await settings(crew).getByRole("heading", { name: "Appearance", level: 1 }).waitFor();
});

after(() => crew?.close());

const theme = (name: string) => settings(crew).getByRole("radiogroup", { name: "Theme" }).getByRole("radio", { name, exact: true });
const size = (of: "Chat" | "Terminal") => settings(crew).getByRole("slider", { name: `${of} text` });
const sample = (name = /^Chat text at/) => settings(crew).getByRole("img", { name });
const isDark = () => crew.window.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches);
const tops = () => settings(crew).getByRole("slider").evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().top)));
const dimmed = () => sample().locator("[data-pane]").evaluateAll((all) => all.filter((one) => getComputedStyle(one).opacity !== "1").map((one) => (one as HTMLElement).dataset.pane));

test("the theme is the window's, and the sample turns with it", async () => {
  assert.equal(await theme("System").getAttribute("aria-checked"), "true");
  const ground = () => sample().locator("[data-pane=chat]").first().evaluate((one) => getComputedStyle(one).backgroundColor);
  await theme("Light").click();
  await waitFor(async () => !(await isDark()), { message: "the window turns light" });
  const light = await ground();
  // By the arrows, as any choice of one.
  await theme("Light").press("ArrowRight");
  await waitFor(isDark, { message: "the window turns dark" });
  await waitFor(async () => (await sample().locator("[data-pane=chat]").count()) === 1, { message: "nothing is left of how it was" });
  assert.notEqual(await ground(), light);
  await theme("System").click();
});

test("a size is seen as it is chosen, where it is, and moves nothing", async () => {
  const before = await tops();
  await sample(/^Chat text at 15 px, terminal text in System at 13 px$/).waitFor();
  await size("Chat").press("End");
  await sample(/^Chat text at 20 px/).waitFor();
  // Twice while the theme is still changing.
  assert.equal(await sample().getByText("Why do they fail?").last().evaluate((one) => getComputedStyle(one).fontSize), "20px");
  await waitFor(async () => (await dimmed()).join() === "side,terminal", { message: "only the chat is clear" });
  await size("Terminal").press("Home");
  await sample(/terminal text in System at 10 px$/).waitFor();
  await waitFor(async () => (await dimmed()).join() === "side,chat", { message: "only the terminal is clear" });
  assert.deepEqual(await tops(), before);
});

test("the other look has no sample, and what was chosen", async () => {
  await crew.window.getByRole("combobox", { name: "Preview" }).click();
  await crew.window.getByRole("option", { name: "Compact" }).click();
  await sample().waitFor({ state: "detached" });
  assert.equal(await theme("System").getAttribute("aria-checked"), "true");
  assert.equal(await size("Chat").getAttribute("aria-valuetext"), "20");
  assert.equal(await settings(crew).getByRole("radiogroup", { name: "Terminal font" }).getByRole("radio", { name: "System", exact: true }).getAttribute("aria-checked"), "true");
});
