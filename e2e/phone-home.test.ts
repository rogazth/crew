// A phone's list, its first screen: what is pressed there takes a thumb, all of it has one edge, and nothing goes past the screen.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Locator } from "playwright-core";
import type { Session } from "../src/lib/types.ts";
import { launchCrew, type Crew } from "./harness.ts";
import { openPhone, type Phone } from "./phone.ts";
import { shotOf } from "./pictures.ts";

const LONG = "A bot whose name goes on well past where any screen ends";
let crew: Crew;
let phone: Phone;

before(async () => {
  crew = await launchCrew();
  for (const name of ["Ada", LONG]) await crew.request<Session>("session_create", { workspaceId: crew.workspaces[0]!.id, kind: "bot", name, provider: "claude", model: "", description: "", autonomy: "full", worktree: null });
  phone = await openPhone(crew);
  await phone.page.locator(`[data-bot][aria-label="${LONG}"]`).waitFor();
});
after(async () => {
  await phone?.close();
  await crew?.close();
});

const box = async (of: Locator) => (await of.boundingBox())!;

test("the list is of a phone's size, at 390 and at 320", async () => {
  const { page } = phone;
  const button = (name: string) => page.locator(".win-side").getByRole("button", { name, exact: true });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const name of ["Workspace settings", "Settings", "New"]) {
      const { width: wide, height } = await box(button(name));
      assert.ok(wide >= 44 && height >= 44, `${name} is ${wide} by ${height} at ${width}`);
    }
    const search = await box(button("Search"));
    assert.equal(search.x, 16);
    assert.equal((await box(button("Settings"))).x + 44, width - 16);
    assert.equal((await box(page.locator(".win-first [aria-hidden]").first())).x, 16, "the workspace's picture");
    assert.equal((await box(page.locator('[data-bot][aria-label="Ada"] [data-bot-face]').first())).x, 16, "a bot's face");
    const list = await page.locator(".win-list").evaluate((one) => one.scrollWidth - one.clientWidth);
    assert.equal(list, 0, "it goes to no side");
    const name = await page.locator(`[data-bot][aria-label="${LONG}"] [data-bot-name]`).evaluate((one) => one.scrollWidth > one.clientWidth && getComputedStyle(one).textOverflow);
    assert.equal(name, "ellipsis");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await shotOf(page, "phone-home");
});

test("Settings' menus are of the list's rows, and on a screen that is the menu itself nothing is marked as the one that is open", async () => {
  const { page } = phone;
  const side = page.locator(".win-side");
  const button = (name: string) => side.getByRole("button", { name, exact: true });
  /** How high a row is, what its words are written in and how wide the room of its picture, and where that starts. */
  const row = (of: Locator) =>
    of.evaluate((one) => {
      const lead = one.firstElementChild!.getBoundingClientRect();
      return { high: one.getBoundingClientRect().height, font: getComputedStyle(one).fontSize, lead: lead.width, left: lead.left - one.closest(".win-turn > *")!.getBoundingClientRect().left };
    });
  const marked = () => side.locator("[aria-current], .bg-on").filter({ visible: true }).count();
  const aside = () => page.evaluate(() => [document.documentElement, ...document.querySelectorAll(".win-list, .phone-page")].reduce((most, one) => Math.max(most, one.scrollWidth - one.clientWidth), 0));
  const back = async () => {
    await page.locator("button.phone-back:not([inert] *)").filter({ visible: true }).tap();
    await page.waitForTimeout(700);
  };

  // A chat and a place are gone to, and come back from.
  await page.locator('.win-list [data-bot][aria-label="Ada"]').tap();
  await page.waitForTimeout(700);
  await back();
  assert.equal(await marked(), 0, "nor the chat that was come back from");
  const places = side.getByRole("navigation", { name: "Places" });
  const main = await row(places.getByRole("button").first());
  await places.getByRole("button").first().tap();
  await page.waitForTimeout(700);
  await back();
  assert.equal(await marked(), 0, "nor the place");
  await shotOf(page, "phone-home");

  for (const [opens, menu] of [["Settings", "Settings"], ["Workspace settings", "Workspace settings"]] as const) {
    await button(opens).tap();
    const rows = page.getByRole("navigation", { name: menu }).getByRole("button");
    await rows.first().waitFor();
    await page.waitForTimeout(700);
    assert.deepEqual(await row(rows.first()), main, menu);
    await rows.first().tap();
    await page.waitForTimeout(700);
    await back();
    assert.equal(await marked(), 0, `${menu}: nor the one that was come back from`);
    assert.equal(await aside(), 0);
    await shotOf(page, `phone-menu-${menu.toLowerCase().replace(" ", "-")}`);
    await back();
  }
  await page.setViewportSize({ width: 320, height: 568 });
  await button("Settings").tap();
  await page.getByRole("navigation", { name: "Settings" }).waitFor();
  await page.waitForTimeout(700);
  assert.equal(await aside(), 0, "nor at 320");
  await shotOf(page, "phone-menu-settings-320");
  await page.setViewportSize({ width: 390, height: 844 });
  assert.deepEqual(phone.errors, []);
});
