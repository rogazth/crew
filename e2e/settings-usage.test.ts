// Settings' Usage: what is used of each account limit by limit, what the tokens went to by model and by day, the days and the providers that are asked for, and the ways that lead here.
// The limits and the tokens are acted out (src/state/providerUse.pretend.ts). With E2E_SHOTS=<dir> it leaves pictures there.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { launchBrowser } from "./browser.ts";
import { sections, settings } from "./connectors.ts";
import { waitFor, type Crew } from "./harness.ts";

const SHOTS = process.env.E2E_SHOTS;
let crew: Crew;

const page = () => settings(crew);
const title = () => page().getByRole("heading", { name: "Usage", level: 1 });
const sidebar = () => crew.window.getByRole("complementary", { name: "Sidebar" });
const parts = () => page().getByRole("group", { name: "Tokens by model" }).getByRole("button");
const said = () => parts().evaluateAll((all) => all.map((one) => one.getAttribute("aria-label") ?? ""));
const of = (provider: string) => page().getByRole("group", { name: "Providers" }).getByRole("checkbox", { name: new RegExp(`^${provider}`) });
const days = () => page().getByRole("slider", { name: "Tokens by day" });
const look = async (name: string) => {
  await crew.window.getByRole("combobox", { name: "Preview" }).click();
  await crew.window.getByRole("option", { name, exact: true }).click();
};

async function shot(name: string) {
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  await crew.window.screenshot({ path: path.join(SHOTS, `usage-${name}.png`) });
}

before(async () => {
  crew = await launchBrowser({ repos: ["app"] });
  crew.window.setDefaultTimeout(15_000);
  await sidebar().getByRole("button", { name: "Settings", exact: true }).click();
  await sections(crew).getByRole("button", { name: "Usage", exact: true }).click();
  await title().waitFor();
});
after(() => crew?.close());

test("each account has all its limits, and when each starts over", async () => {
  const claude = page().getByRole("region", { name: "Claude, ana@acme.com", exact: true });
  await claude.waitFor();
  assert.equal(await claude.getByRole("meter").count(), 3);
  assert.equal(await claude.getByRole("meter", { name: "Claude, ana@acme.com, 5 hours, used" }).getAttribute("aria-valuenow"), "38");
  await claude.getByText("62% left", { exact: true }).waitFor();
  await claude.getByText(/^Renews at \d+:\d\d [ap]m$/).waitFor();
  // Its week is spent: it is said in words.
  await page().getByRole("region", { name: "Claude, ana@example.com", exact: true }).getByText("Limit reached").waitFor();
  await shot("whole");
});

test("the providers that are picked and the days that are asked for are those of the map and of the chart", async () => {
  await waitFor(async () => (await said()).some((one) => one.startsWith("Opus 5.5, Claude")), { message: "each model has its part" });
  assert.equal(await days().getAttribute("aria-valuemax"), "29");
  await of("Claude").click();
  await waitFor(async () => (await said()).every((one) => !one.includes(", Claude, ")), { message: "its models are gone" });
  assert.ok((await said()).length > 0);
  await of("Claude").click();
  await waitFor(async () => (await said()).some((one) => one.includes(", Claude, ")), { message: "they are back" });
  await page().getByRole("radiogroup", { name: "Period" }).getByRole("radio", { name: "7 days" }).click();
  await waitFor(async () => (await days().getAttribute("aria-valuemax")) === "6", { message: "a week of days" });
});

test("a day is read by the arrows, and a part of the map by the mouse", async () => {
  assert.match((await days().getAttribute("aria-valuetext"))!, /^Today, \d/);
  await days().focus();
  await days().press("ArrowLeft");
  assert.equal(await days().getAttribute("aria-valuenow"), "5");
  await days().blur();
  await parts().first().hover();
  await crew.window.getByText("Cache read").waitFor();
  await shot("model");
  await crew.window.mouse.move(5, 5);
});

test("with nothing read there is nothing drawn", async () => {
  await look("No usage");
  await page().getByText("No usage yet").waitFor();
  assert.equal(await page().getByRole("meter").count(), 0);
  assert.equal(await days().count(), 0);
  await look("Accounts");
  await days().waitFor();
});

test("the foot of the sidebar leads here", async () => {
  await crew.window.keyboard.press("Escape");
  await page().waitFor({ state: "detached" });
  await sidebar().getByRole("button", { name: /^Usage\. / }).click();
  await crew.window.getByRole("dialog", { name: "Usage" }).getByRole("button", { name: "All usage" }).click();
  await title().waitFor();
});
