// Settings, Appearance: the theme turns the window at once, and what is chosen for chats and terminals shows in their samples.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { openConnectors, sections, settings } from "./connectors.ts";
import { launchCrew, waitFor, type Crew } from "./harness.ts";

let crew: Crew;

before(async () => {
  crew = await launchCrew();
  await openConnectors(crew);
  await sections(crew).getByRole("button", { name: "Appearance", exact: true }).click();
  await settings(crew).getByRole("heading", { name: "Appearance", level: 1 }).waitFor();
});

after(() => crew?.close());

const theme = (name: string) => settings(crew).getByRole("radio", { name, exact: true });
const isDark = () => crew.window.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches);
const heads = () => settings(crew).getByRole("heading", { level: 2 }).evaluateAll((all) => all.map((one) => `${one.textContent} ${Math.round(one.getBoundingClientRect().top)}`));

test("the theme is the window's, and each picture has its own colours in both", async () => {
  assert.equal(await theme("System").getAttribute("aria-checked"), "true");
  const inkOf = (name: string) => theme(name).evaluate((one) => getComputedStyle(one.querySelector(".bg-ink")!).backgroundColor);
  await theme("Light").click();
  await waitFor(async () => !(await isDark()), { message: "the window turns light" });
  const pictures = await Promise.all([inkOf("Light"), inkOf("Dark")]);
  assert.notEqual(pictures[0], pictures[1]);
  // By the arrows, as any choice of one.
  await theme("Light").press("ArrowRight");
  await waitFor(isDark, { message: "the window turns dark" });
  assert.deepEqual(await Promise.all([inkOf("Light"), inkOf("Dark")]), pictures);
  await theme("System").click();
});

test("a size is seen as it is chosen, and moves nothing", async () => {
  const before = await heads();
  assert.deepEqual(before.map((one) => one.split(" ")[0]), ["Theme", "Chat", "Terminal"]);
  const [chat, terminal] = [settings(crew).getByRole("slider", { name: "Text size" }).first(), settings(crew).getByRole("slider", { name: "Text size" }).last()];
  await settings(crew).getByRole("img", { name: "Chat text at 15 px" }).waitFor();
  await chat.press("End");
  const sample = settings(crew).getByRole("img", { name: "Chat text at 20 px" });
  assert.equal(await sample.evaluate((one) => getComputedStyle(one).fontSize), "20px");
  await terminal.press("Home");
  await settings(crew).getByRole("img", { name: "Terminal text in System at 10 px" }).waitFor();
  assert.deepEqual(await heads(), before);
});
