// ⌘G in every find bar: the same keys, wherever the focus is.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { html, keysInPage, launchBrowser, loaded, openPage, over, serveWeb, type Web } from "./browser.ts";
import { MOD, waitFor, type Crew } from "./harness.ts";
import { answerTo, goTo, openTerminal } from "./terminals.ts";

let crew: Crew;
let web: Web;
const mod = process.platform === "darwin" ? "meta" : "control";

before(async () => {
  web = await serveWeb({ "/words": html("Words", "needle one<br>needle two<br>needle three") });
  crew = await launchBrowser();
});
after(async () => {
  await crew?.close();
  await web?.close();
});

const reads = (on: ReturnType<typeof over>, said: string) => on.getByRole("search").getByRole("status").getByText(said, { exact: true }).waitFor();

test("in a page, from its field and from the page itself", async () => {
  const url = `${web.origin}/words`;
  await openPage(crew, url);
  await loaded(crew, url);
  await keysInPage(crew, url, "f", [mod]);
  await over(crew).getByRole("textbox", { name: "Find in page" }).fill("needle");
  await reads(over(crew), "1 of 3");
  await crew.window.keyboard.press(`${MOD}+g`);
  await reads(over(crew), "2 of 3");
  await keysInPage(crew, url, "g", [mod]);
  await reads(over(crew), "3 of 3");
  await keysInPage(crew, url, "g", [mod, "shift"]);
  await reads(over(crew), "2 of 3");
});

test("in a terminal", async () => {
  await openTerminal(crew);
  await answerTo(crew, "echo gannet >/dev/tty; echo gannet >/dev/tty");
  await goTo(crew);
  await crew.window.keyboard.press(process.platform === "darwin" ? "Meta+f" : "Control+Shift+f");
  const field = crew.window.getByRole("textbox", { name: "Find in terminal" });
  await field.fill("gannet");
  const said = crew.window.getByRole("search", { name: "Find in terminal" }).getByRole("status");
  await waitFor(async () => /^\d+ of [2-9]$/.test((await said.textContent()) ?? ""), { message: "it looked" });
  const [, at, count] = /(\d+) of (\d+)/.exec((await said.textContent())!)!.map(Number);
  const is = (place: number) => waitFor(async () => (await said.textContent()) === `${place} of ${count}`, { message: `it is at ${place}` });
  await crew.window.keyboard.press(`${MOD}+Shift+g`);
  await is(at! === 1 ? count! : at! - 1);
  await crew.window.keyboard.press(`${MOD}+g`);
  await is(at!);
  assert.equal(await field.evaluate((one) => one === document.activeElement), true);
});
